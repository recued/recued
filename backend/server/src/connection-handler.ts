import { currentConnectionAuth, encodeAuthForStorage, decodeAuthFromStorage } from './connection-auth-storage.js';
import { currentServiceConfig } from './connection-service-address.js';
import { mcpConnectionFetch, normalizeMcpConnectionTrust } from './mcp-connection-trust.js';
import { mcpProbeHealthJson, readMcpToolObservation } from './mcp-tool-observation.js';
import { buildMcpPackChangeReview, type McpPackChangeSources } from './mcp-pack-change-review.js';
import { mcpUnreadReason } from './mcp-unread-reason.js';
export { encodeAuthForStorage, decodeAuthFromStorage } from './connection-auth-storage.js';
import { resolveConnectionOAuthApp,assertConnectionOAuthAppCurrent } from './connection-saved-oauth-app.js';
import type { OAuthAppConfigStore } from './oauth-app-config-store.js';
import { connectionAccessAuthority, recordConnectionAccessEvidence, type ConnectionAccessCheck } from './connection-access-evidence.js';
/** D-125 Phase 2.1 — rpc handlers for `collection.connection.*`.
 *  D-125 Phase 2.2 — at-rest auth encryption swapped to AEAD via the
 *  `connection` HKDF sub-DEK; the pair-sync WS rpc ships the same
 *  ciphertext blob unchanged (pair clients hold the sub-DEK derivation
 *  inputs; the server is the storage authority).
 *
 *  Core lifecycle methods: list / enroll / update / verified credential
 *  rotation / delete / probe. Server is authoritative — the durable SQLite
 *  row lives in `storage/connection-store.ts`.
 *
 *  ⛔ Clients PULL the record; they do not mirror it. This said "paired
 *  clients mirror via the pair sync wire … pair sync rides on
 *  `contract.connection_record.*` (sync_transport: 'pair' per D-166)".
 *  Neither exists: `sync_transport` is absent from `contract-schema.ts`
 *  and `contract.connection_record` has no runtime path. What actually
 *  happens is `collection.connection.list` on demand plus a
 *  `recipe_runnability_changed` broadcast recomputed post-commit by
 *  `recipeRunnabilityBroadcast` — there is no connection-record kind in
 *  `DEFAULT_SUBSCRIPTIONS`. Ruled won't-do 2026-08-11 (D-166 amendment).
 *  D-168 retired cloud sync entirely — there is no cloud `/v1/sync` route.
 *
 *  Auth handling: the rpc accepts `ConnectionAuth` plaintext over
 *  the secure pair channel. `encodeAuthForStorage` AEAD-encrypts under
 *  the connection sub-DEK (`recued/v1/sub-dek/connection`) with AAD
 *  bound to `${kind}/${name}` so blobs cannot be moved between rows.
 *  The wire format is `iv || ct` packed and base64-encoded — same
 *  shape every other AEAD store on the server uses. When the deps
 *  omit `getEncryptionKey` entirely (dbless harnesses, the
 *  uninitialized FileVault state), the function falls back to the
 *  P2.1 base64-JSON placeholder so test fixtures and brand-new
 *  installs continue to round-trip without a Master DEK in scope.
 *  When `getEncryptionKey` is present but returns null (FileVault
 *  locked), the call throws `locked` — matching the discipline every
 *  other sub-DEK consumer enforces (blob-store, sqlite-cache-store).
 *  The `connectionViewFromRow` projection on read paths strips this
 *  field regardless, so plaintext never appears in `ConnectionView`
 *  responses.
 *
 *  Probe is per-kind in spec § 2.4 (api / mcp / notification with
 *  subtype branches). Enrollment stamps the honest pre-probe baseline
 *  (`unknown`); `collection.connection.probe` performs the live check and
 *  replaces it. The Settings "Save and probe" host calls those rpcs in
 *  sequence so a failed check never rolls back a successfully stored row. */

import { createHash } from 'node:crypto';
import { describeS3BackupConnection } from './archive/remote-backups.js';
import { createS3Client, S3Error } from './collections/file/adapters/s3/client.js';

import {
  RpcError,
  connectionViewFromRow,
  connectionRowKey,
  composeRealmBaseUrl,
  getVendorProvider,
  resolveVendorOAuthEndpoints,
  withSavedOAuthAppProvider,
  buildGenericVendorProvider,
  vendorOAuthRequestedScopes,
  vendorOAuthRedirectChoices,
  canonicalizeSubresourcePath,
  SUBRESOURCE_PATH_MAX_LEN,
  validateHeaderAuthEntries,
  describeHeaderAuthIssue,
  validateBodyFieldAuthEntries,
  describeBodyFieldAuthIssue,
  validateEnvAuthEntries,
  describeEnvAuthIssue,
  MESSAGE_MATCH_CONFIG_KEY,
  validateMessageMatchPatterns,
  applyRequestSignature,
  isConnectionSigningScheme,
  CONNECTION_SIGNING_SCHEMES,
  CONNECTION_AUTH_TYPES,
  CONNECTION_CREDENTIAL_ROTATION_ATTEMPT_ID_REGEX,
  CONNECTION_CREDENTIAL_SAFE_STOP_TOKEN_REGEX,
  connectionCredentialRejectionCorrection,
  connectionCredentialRejectionTriage,
  accountHandsOutKeys,
  accountKeySource,
  isValidOAuthEndpointUrl,
  CONNECTION_INBOUND_SECRET_FIELDS,
  getMessengerVendorDeclaration,
  messengerVendorSupportsIngressMode,
  resolveMessengerConnectionIngressMode,
  MESSENGER_INGRESS_MODE_CONFIG_KEY,
  MESSENGER_AUTH_KIND_CONNECTION_TYPES,
  MESSENGER_PRINCIPAL_CONFIG_KEY,
  NOTIFICATION_SUBTYPES as CONTRACT_NOTIFICATION_SUBTYPES,
  resolveBearerAccessToken,
  MCP_PROGRAM_START_MS,
  MESSENGER_PROBE_TOKEN_PLACEHOLDER,
  vendorHasEngagement,
  effectiveConnectionHealth,
  GENERATED_PACK_PUBLISHER,
  diagnosePeerBinding,
  MCP_PEER_CONTRACT_CONFIG_KEY,
  MCP_PEER_ADMISSION_CONFIG_KEY,
  invalidExchangeAdmissionEntries,
  profileCatalogSlugs,
  profileForCatalog,
  isAuthenticationHistoryExportQuery,
} from '@recued/contracts';
import type {
  ConnectionAuth,
  ConnectionCatalogGrant,
  ConnectionCredentialPostSafeStopVerificationSummary,
  ConnectionCredentialRejectionCorrection,
  ConnectionCredentialRejectionResolution,
  ConnectionCredentialRotationActivity,
  ConnectionCredentialRotationFailureReason,
  ConnectionCredentialRotationOutcome,
  ConnectionCredentialRotationSafeStop,
  ConnectionCredentialRotationSafeStopAcknowledgement,
  ConnectionCredentialRotationSafeStopSummary,
  ConnectionCredentialRejectionTriageStage,
  ConnectionCredentialVerification,
  ConnectionDataPurgeSummary,
  ConnectionHealth,
  McpPushCapability,
  ConnectionKind,
  ConnectionRow,
  ConnectionVendorEntity,
  ConnectionView,
  HandlerSlice,
  IngredientManifest,
  InstallAccessTier,
  InstallAudienceSelection,
  MessageMatchPattern,
  MessengerVendorDeclaration,
  OperationGroupGrantView,
  ServerRpcRegistry,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import type { WsClient } from './ws-server.js';
import type { RecipeRunnabilityBroadcaster } from './recipe-runnability-handler.js';
import {
  resolveConnectionVendor,
  type ConnectionCredentialRotationAttemptRow,
  type ConnectionStoreSqlite,
  type ConnectionUpsert,
} from './storage/connection-store.js';
import type { ContractGrantStore } from './storage/contract-grant-store.js';
import type { ConnectionOperationProfileStore } from './connection-operation-profile.js';
import { deriveAllowedOperations } from './connection-operation-profile-boot.js';
import {
  completeVendorOAuth,
  VendorOAuthError,
  type HttpFetcher,
} from './connection-vendor-oauth.js';
import { makeBoundedOriginHttpFetcher } from './bounded-origin-http-fetcher.js';
import {
  startVendorOAuth,
  defaultFlowId,
  defaultClaimSecret,
  defaultCodeVerifier,
  type VendorOAuthFlowStore,
  type VendorOAuthResultStore,
  type VendorOAuthResult,
} from './connection-vendor-oauth-flow.js';
import { canonicalServerPublicOrigins } from './public-address.js';
import type { ServerIdentity } from './identity/index.js';
import {
  createEnsureFreshAuth,
  composeApiUrl,
  MCP_TOOL_LIST_PROBE_MAX_PAGES,
  fetchOriginPinned,
  parseMcpToolListPage,
  probeMcpLegacySseTools,
  probeMcpPushSupport,
  probeMcpStreamTools,
  readMcpHttpEnvelope,
  refreshOAuth2,
  connectionApiAccessKey,
  connectionAuthSecrets,
  hideValues,
  resolveStdioMcpLaunchSpec,
  vendorLimit,
  withStdioLaunchSecrets,
} from '@recued/ingredients';
import type { StdioSpawn, WsConnect } from '@recued/ingredients';
import {
  MCP_LEGACY_PROTOCOL_VERSION,
  MCP_MODERN_PROTOCOL_VERSION,
  handshakeMcpHttpHeaders,
  isModernMcpProtocolError,
  modernMcpHttpHeaders,
  modernMcpRequestMeta,
  selectMcpDiscoverVersion,
  selectMcpLegacyInitializeVersion,
  withModernMcpRequestMeta,
} from '@recued/ingredients/mcp-protocol.js';
import type { McpToolDescriptor } from '@recued/contracts';
// D-225 Slice 2 — descriptor hashes for drift detection, computed at probe.
import {
  mcpGeneratedPackSlug,
  mcpMintedHashes,
  mcpMintedHashesFromCatalog,
  mcpPackManifest,
  mcpPackReviewRows,
  mcpToolDescriptorFingerprint,
  mcpToolsDriftFromHashes,
  subtractReflectedMcpTools,
} from '@recued/ingredient-authoring';
import type { McpPackReviewRow } from '@recued/contracts';
import { resolveSharePointDriveId } from './sharepoint-drive-resolver.js';
import { refusesSignIn } from './sign-in-refusal.js';
import {
  generateConnectionSetupGuide,
  type ConnectionSetupGuideDeps,
} from './connection-setup-guide.js';
import { makeConnectionRuntimeBaseIssueSink } from './connection-runtime-base-issue.js';
import type { ManagedOAuthService } from './managed-oauth-service.js';
import { managedOAuthVerificationUrl } from '@recued/contracts';
import { verifyManagedOAuthAccess, verifyDirectOAuthAccess } from './managed-oauth-verification.js';
import { createManagedOAuthMigration } from './managed-oauth-migration.js';
import { createDirectOAuthSwitch } from './direct-oauth-switch.js';
import { persistNativeOAuthRenewal } from './native-oauth-renewal.js';
import { isAuthenticationIncidentHistoryQuery } from '@recued/contracts';
import { authenticationRepairMethod } from './authentication-repair-action-store.js';
const repairMethod = (deps: ConnectionRpcDeps, auth: ConnectionAuth) => authenticationRepairMethod(auth,
  auth.type === 'managed_oauth' ? deps.managedOAuth?.profileLabel?.(auth.broker_profile_id)
    : auth.type === 'oauth2_refresh' && auth.saved_oauth_app ? deps.oauthAppConfig?.getApp(auth.saved_oauth_app.issuer, auth.saved_oauth_app.id)?.label : undefined);

export interface ConnectionRpcDeps {
  mailAccountCapabilities?: (slug: string) => import('@recued/contracts').MailAccountCapabilities;
  authenticationAccess?: import('./authentication-access-verification.js').AuthenticationAccessService;
  authenticationRepairTargets?(name: string): readonly import('@recued/contracts').AuthenticationRepairTarget[];
  authenticationRepairs?: () => Promise<import('@recued/contracts').AuthenticationRepairWorklist>;
  authenticationHistory?: import('@recued/contracts').AuthenticationIncidentHistoryCaller;
  authenticationHistoryExport?: import('@recued/contracts').AuthenticationHistoryExportCaller;
  collectionAuthentication?: import('./collection-authentication-service.js').CollectionAuthenticationService;
  collectionOAuthAppSwitch?: import('./collection-oauth-app-switch.js').CollectionOAuthAppSwitchService;
  oauthAppConfig?: OAuthAppConfigStore;
  /** D-322 — the same broker service used by native API execution. */
  managedOAuth?: ManagedOAuthService;
  /** First-class collections may reference a saved managed API account. */
  assertCollectionUnreferenced?: (name: string, change?: 'remove' | 'replace') => void;
  store: ConnectionStoreSqlite;
  /** Owner-triggered, read-only API setup assistant. The caller supplies the
   *  configured-model invocation; the guide module owns request minimization,
   *  prompt construction, and output validation. Absent → the UI receives an
   *  honest not-configured result rather than a synthetic guide. */
  setupGuide?: ConnectionSetupGuideDeps;
  /** Injectable clock — defaults to `Date.now`. */
  now?: () => number;
  /** Connection sub-DEK provider. Returns the unlocked key when the
   *  FileVault is open, null when locked. Omit entirely for dbless /
   *  uninitialized harnesses — the encoder falls back to opaque
   *  base64-JSON so existing test fixtures keep round-tripping. */
  getEncryptionKey?: () => Uint8Array | null;
  /** D-129 P1.2 — http fetcher for the `completeVendorOAuth` rpc.
   *  Defaults to the global `fetch`; tests inject a fake matching the
   *  narrow `HttpFetcher` shape. The same fetcher serves both the
   *  token-exchange POST and the access-token introspection GET. */
  fetcher?: HttpFetcher;
  /** A real `fetch` (full `Response` shape) for trusted connection-side token
   *  exchange and the D-192 SharePoint resolver. For SharePoint this covers the
   *  site→drive resolution at enroll: the OAuth token refresh (`refreshOAuth2`,
   *  which needs `typeof fetch`, not the narrow `HttpFetcher` above) + the Graph
   *  `/drive` call. Defaults to the global `fetch`; tests inject a fake. Only
   *  invoked on a `sharepoint` enroll that supplied a `site_url` + no `drive_id`. */
  resolveFetch?: typeof fetch;
  /** Node-backed MCP stream capabilities used by the manual health probe.
   *  Production reuses the same connector/spawner instances as live MCP
   *  execution. Optional for portable/dbless harnesses; a missing capability
   *  produces an honest `unknown` health rather than attempting a fake probe. */
  wsConnect?: WsConnect;
  spawnStdioMcp?: StdioSpawn;
  /** How long a local program has to start and list its tools. Without it, the 10 seconds every check has. */
  programStartMs?: number;
  /** D-136 P6 — cascade engine reference. When wired, the delete
   *  handler invokes `cascadeForConnectionDelete(kind, name, vendor)`
   *  AFTER the row is removed from the connection store so vendor-
   *  scope enrichment rows are tombstoned alongside the scenario
   *  rows. Optional — db-less / harness paths skip cleanly; when
   *  absent the delete still removes the connection row but enrichment
   *  cleanup waits for the next housekeeping cascade fire. */
  /** D-225 Slice 2 — install a pack the runtime generated from this
   *  connection's `tools/list`. Supplied as a CLOSURE rather than by threading
   *  `PackInstallRpcDeps` in here: the install surface is large, the connection
   *  handler needs exactly one verb from it, and the composition site already
   *  holds the whole bundle. Same shape as `cascadeForConnectionDelete`.
   *
   *  Absent (dbless / partial harnesses) → `mcpPackCommit` refuses rather than
   *  half-succeeding. */
  installGeneratedPack?: (
    manifest: unknown,
    /** D-228 slice 3 — the install-point grant selection, forwarded verbatim to
     *  `packs.install`. Absent ⇒ its fail-closed default (authored read /
     *  `approval: ask` only). */
    install_scope?: unknown,
  ) => Promise<void>;
  /** D-225 Slice 2 — look up an INSTALLED generated pack's catalog manifest by
   *  slug, for the drift badge. A closure for the same reason
   *  `installGeneratedPack` is one: the connection handler needs a lookup, not
   *  the manifest registry's whole surface. Absent ⇒ the badge reports
   *  `unknown` rather than a false all-clear. */
  getInstalledCatalog?: (slug: string) => IngredientManifest | null;
  mcpPackChangeSources?: McpPackChangeSources;
  /** D-294 — the Access and audience an INSTALLED generated pack holds now, so its re-review
   *  starts there rather than at a first install's defaults. `null` when the pack is not
   *  installed. Absent ⇒ the review starts at the defaults, as before. */
  currentGeneratedPackChoices?: (packSlug: string) => {
    access?: InstallAccessTier;
    audience: InstallAudienceSelection;
  } | null;
  /** D-225 auto-mint — the tool names this server exposes to the contract a peer
   *  presents when it calls us (`config.peer_contract_id`). The ONLY input to the
   *  loopback diff; see `peer-exposed-tools.ts` for what it reads and why both of
   *  its axes are needed.
   *
   *  A closure for the same reason `installGeneratedPack` is one: this handler
   *  needs one question answered, not two stores threaded in.
   *
   *  ⚠ Absent (dbless / partial harness) ⇒ NO subtraction, so a mint against a
   *  Recued peer would take the reflection. That direction is chosen: an absent
   *  filter must not silently REMOVE ops, and a generated pack installs inert
   *  (`write` + `ask`, `grant_default: off`), so the cost of the open direction
   *  is a duplicate op nobody has granted rather than an authority leak. */
  exposedToolNamesForPeerContract?: (contract_id: string) => readonly string[];
  /** D-228 slice 3 — carry the owner's existing per-tool `read` classification
   *  onto the freshly minted pack ops, so the chat swap does not silently add an
   *  approval prompt to a tool the owner already classified.
   *
   *  A closure for the same reason `installGeneratedPack` is one, and invoked
   *  from ONE place (`applyGeneratedPackInstall`) so the auto-mint and the
   *  owner's Save cannot diverge on it.
   *
   *  ⚠ Absent ⇒ no carry-over ⇒ every op keeps `write` + `ask`. Safe, and merely
   *  the friction the swap would otherwise introduce; never a loosening. */
  carryMcpToolClassifications?: (input: {
    connection_name: string;
    pack_slug: string;
  }) => void;
  /** D-225 Slice 2 — tear down the generated pack when its MCP connection is
   *  deleted. Uninstalls the pack AND purges its owner rulings.
   *
   *  ⛔ The reverse direction (uninstalling the pack removes the connection)
   *  exists too, so the two could recurse. The cycle is broken STRUCTURALLY at
   *  the composition site: the deps object this closure hands the uninstall
   *  path OMITS the reverse hook, so the capability to come back here is not
   *  merely unused — it is absent. A flag would be something to forget.
   *
   *  Best-effort, like `cascadeForConnectionDelete`: a teardown failure must not
   *  fail the delete, because the connection row is already gone and refusing
   *  would leave the owner unable to retry. */
  teardownGeneratedPack?: (pack_slug: string) => Promise<void>;
  /** D-225 amendment (2026-11-27, `mcp-curated-pack.ts`) — the catalogs bound to
   *  a connection other than its own generated pack's. A connection with one is
   *  served by a curated marketplace pack, which supersedes the generated pack:
   *  no mint, no owner Save, and the status says which pack serves it.
   *
   *  ⚠ Absent (dbless / partial harness) ⇒ every connection reads as uncovered,
   *  which is the behaviour before the amendment, never a loosening. */
  curatedCatalogsFor?: (connection_name: string, generated_slug: string) => string[];
  cascadeForConnectionDelete?: (
    kind: 'api' | 'mcp' | 'notification',
    name: string,
    vendor?: string,
  ) => void;
  /** D-192 source-data-removal — the opt-in teardown purge. When wired AND
   *  the delete carries `remove_mirror_data: true`, the handler fans the
   *  per-Source hard-delete over every registry Source the connection owns
   *  (pre-bound to the warehouse stores at composition) and returns the summed
   *  counts on the rpc response. Optional — absent (dbless / unwired) or
   *  unchecked, the connection is removed with its mirror records left in place
   *  (the ratified default).
   *
   *  ⛔ TWO CORRECTIONS, 2026-09-15. This said the purge runs "AFTER the row is
   *  removed". IT RUNS BEFORE, and must: `store.delete` fires the source-boot
   *  delete hooks which `unregisterSource` every Source of this connection,
   *  after which `listSources()` is blind and the purge would remove nothing.
   *  The handler's own comment at the call site has always said so — this
   *  description said the opposite, which is exactly the reading that would lead
   *  someone to "fix" the ordering and silently break the purge.
   *
   *  ⛔ It also said "Best-effort". No longer, for the opted-in case: a purge
   *  throw now FAILS the delete and KEEPS the row, because `store.delete`
   *  destroys the purge's only recovery path and the old justification
   *  ("idempotent + re-runnable") was false. See the call site. */
  purgeConnectionData?: (input: {
    connection_name: string;
    vendor?: string;
    /** D-192 slice 4 — messenger vendor (slack/telegram) for the contact-link
     *  retract leg on a notification connection. */
    messenger_vendor?: string;
  }) => ConnectionDataPurgeSummary;
  /** D-192 source-data-removal slice 3c — the read-only "[N] records" preview
   *  count for the removal-confirm dialog (the COUNT twin of
   *  `purgeConnectionData`). Pre-bound to the count stores at composition. When
   *  wired, `handleConnectionPreviewPurge` calls it to fill the checkbox label;
   *  absent (dbless / unwired) → the preview rpc returns 0. Read-only. */
  previewConnectionPurgeCount?: (input: {
    connection_name: string;
    vendor?: string;
    /** D-192 slice 4 — messenger vendor (slack/telegram) for the contact-link
     *  count leg on a notification connection. */
    messenger_vendor?: string;
  }) => number;
  /** D-192 — durable activity ledger for the `source_data_purged` audit row
   *  (the teardown is itself provenance; spec § 3 "Never" tier). Only written
   *  when a purge actually ran. Optional — absent → the purge still runs, just
   *  without the ledger row. */
  // D-232 § 27 — `listInboundContractIds` joins `logActivity` here: the peer
  // binding handshake is answered from the audit trail (who has actually called
  // this server), so the connection list needs to read it as well as write to it.
  auditLog?: Pick<AuditLogStore, 'logActivity' | 'listInboundContractIds'>;
  /** D-165 follow-on — operation-group grant management. When wired, the
   *  `grant/revoke/listOperationGroup` rpcs persist user-manual grants to the
   *  durable `contract.grant` store (`ContractGrantStore`, keyed under the
   *  `__user__` sentinel; D-165 P3.grant migration) + re-derive the live operation
   *  profile (`profileStore` — the SAME instance the gateway's
   *  `connectionProfileResolver` reads) so a freshly-granted write group is
   *  honoured on the next dispatch. `getCatalogManifest` returns the catalog-form
   *  manifest a connection's grants operate against for the given vendor
   *  (`hubspot` / `salesforce` / …) — read live so group validation tracks it +
   *  its `slug` is the grant's `ingredient_id`; returns null/undefined for a
   *  vendor with no registered catalog. Omitted (dbless harness / surfaces without
   *  a catalog) → the three grant rpcs reject `not_configured`. */
  operationGrants?: {
    store: ContractGrantStore;
    profileStore: ConnectionOperationProfileStore;
    getCatalogManifest: (vendor: string) => IngredientManifest | null | undefined;
    /** D-170 gap #2 — resolve a connection bound to a private/local composition
     *  catalog → that catalog's manifest (connection-name → binding → local catalog).
     *  When wired, `ensureGrantableConnection` admits a local-catalog connection (no
     *  registered vendor) so its operation groups are manually grantable; the
     *  re-seed then derives the local catalog's profile. Omitted → registered-vendor
     *  catalogs only (the pre-gap-#2 behaviour). */
    resolveLocalCatalog?: (connection_name: string) => IngredientManifest | null | undefined;
  };
  /** D-148 § A.12 / D-165 enroll-host #1 — vendor OAuth-start substrate.
   *  When wired, `collection.connection.startVendorOAuth` mints a signed
   *  `state` token via `identity`, persists the pending flow (BYO client
   *  creds + the chosen redirect_uri) in `flowStore`, and returns the
   *  authorize URL + the server-identity public key the webclient caches
   *  for the cloud callback page to verify against. `serverPublicUrl`
   *  returns the server's own public base URL(s), preferred first — the best
   *  live one for `/oauth/complete`, then every own address
   *  (`public-address.ts`); one URL is accepted too. REQUIRED because the signed
   *  state carries one (the cloud page forwards the code to
   *  `<server_url>/oauth/complete`) and each forms a direct-redirect choice;
   *  none → the rpc rejects `not_configured`. Omitted entirely (dbless
   *  harness / unwired) → same `not_configured`. `newFlowId` defaults to a
   *  CSPRNG url-safe id; tests inject a deterministic generator. */
  vendorOAuthStart?: {
    identity: ServerIdentity;
    flowStore: VendorOAuthFlowStore;
    serverPublicUrl: () => string | readonly string[] | null;
    newFlowId?: () => string;
    /** Owner-binding nonce generator (D-165 slice 3). Defaults to a 256-bit
     *  CSPRNG secret; tests inject a deterministic value. Returned ONLY on
     *  the start rpc response (to the originating client) + stamped into the
     *  flow record so `takeVendorOAuthResult` can gate the credential. */
    newClaimSecret?: () => string;
    /** PKCE code_verifier generator (RFC 7636). Defaults to a 256-bit CSPRNG
     *  verifier; tests inject a deterministic value. Used only for
     *  `supports_pkce` vendors; stamped into the flow record + never returned
     *  on the response (server-side secret like `claim_secret`). */
    newCodeVerifier?: () => string;
    /** Fork 1 — the union of `required_scopes` the INSTALLED packs need on a
     *  given vendor's connection. When wired, the registered-vendor start path
     *  requests `const-floor ∪ (client-passed scopes ?? this union)` — so a
     *  pack's write scope is requested once its pack is installed, without the
     *  user hand-typing it. Evaluated lazily (only when the client passed no
     *  explicit scope set), so the common B path (client pre-fills + passes)
     *  skips the pack scan. Absent (dbless / unwired) → const only. */
    installedPackScopeUnion?: (vendor: string) => readonly string[];
  };
  /** D-165 slice 3 — vendor OAuth result-claim substrate. When wired,
   *  `collection.connection.takeVendorOAuthResult` consumes the exchanged
   *  credential `/oauth/complete` stashed in `resultStore`, gated on the
   *  owner-binding `claim_secret` the start rpc handed the originating
   *  client. Rides the SAME `resultStore` instance the `oauthComplete
   *  PortDeps` writes (constructed once in `composeListeners`); a mismatch
   *  or absent flow returns `{ result: null }` without consuming. Omitted
   *  (dbless harness / unwired) → the rpc rejects `not_configured`. */
  vendorOAuthResult?: {
    resultStore: VendorOAuthResultStore;
  };
  /** R2 build step 4c.4 — derived-runnability broadcaster. When wired, the
   *  enroll / delete (`api` connections only) + grant / revoke handlers recompute
   *  every recipe's runnability and fan the fresh snapshot on the
   *  `recipe_runnability_changed` bus kind AFTER the mutation commits, so paired
   *  clients re-render the recipes view's status. Best-effort + optional — absent
   *  (dbless / no bus) the mutation still succeeds, just without the live signal. */
  recipeRunnabilityBroadcast?: RecipeRunnabilityBroadcaster;
  /** D-320 phase 3 (3b) — re-derive every webhook recipe's door once an API
   *  connection is deleted: the packs that listed it run elsewhere now, or stop,
   *  and their doors follow. Returns what moved, for the delete to announce. Also
   *  once an API connection is set up anew: a deleted one's name goes back on the
   *  lists that kept it. */
  webhookDoorsMoved?: () => readonly import('@recued/contracts').DishWebhookDoorChange[];
  /** D-194 #6 — the installed pack slugs holding a pack-owned grant on a
   *  connection (`ContractGrantStore.listPacksForConnection`), pre-bound at
   *  composition. When wired, `handleConnectionList` stamps each api row's
   *  `bound_pack_slugs` so the connection-detail "Used by packs" list is
   *  connection-precise (two accounts of one vendor no longer both show every
   *  vendor pack). Absent (dbless / unwired) → the field is left off and the UI
   *  falls back to vendor-match. */
  boundPackSlugsForConnection?: (connection_name: string) => string[];
  /** D-320 §4 — the packs that use a connection by default (`packsUsingConnection`),
   *  pre-bound at composition, stamped as `default_for_pack_slugs`. Absent ⇒ left
   *  off. */
  defaultPackSlugsForConnection?: (connection_name: string) => string[];
  /** D-320 slice 2h — the listed packs signing in through another listed one,
   *  each to it (`packsUsingConnection`), stamped as `pack_holders`. Absent ⇒
   *  left off. */
  packHoldersForConnection?: (connection_name: string) => Record<string, string>;
  /** D-192 S5 — the LIVE merged vendor registry (built-ins + installed-pack
   *  entities, via `liveVendorRegistry(localManifestStore)`), pre-bound at
   *  composition. When wired, `handleConnectionList` stamps each api row's
   *  `supports_engagement_health` (`vendorHasEngagement(vendor, registry)`) so
   *  the Settings → Connections UI shows the engagement-health affordance for
   *  any vendor that declares engagement entities — including a pack-declared
   *  CRM (e.g. Dynamics) the client's built-in-only read would miss. The same
   *  registry the engagement-health data rpc gates on, so the show-gate and the
   *  data-gate agree. Absent (dbless / unwired) → the field is left off and the
   *  UI falls back to a built-in `vendorHasEngagement` read. */
  resolveVendorRegistry?: () => ReadonlyArray<ConnectionVendorEntity>;
}

/** D-322 — fail closed on hosts that have not composed a broker service. */
const requireManagedOAuth = (deps: ConnectionRpcDeps): ManagedOAuthService => {
  if (deps.managedOAuth === undefined) throw new RpcError('not_configured', 'Managed OAuth is unavailable on this server.');
  return deps.managedOAuth;
};

const VALID_KINDS: ReadonlySet<string> = new Set(['mcp', 'api', 'notification']);
const VALID_AUTH_TYPES: ReadonlySet<string> = new Set([
  ...CONNECTION_AUTH_TYPES,
]);
const PROTOTYPE_SENSITIVE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MCP_SUBTYPES: ReadonlySet<string> = new Set(['sse', 'websocket', 'stdio']);
/** The enrollable `notification` subtypes — the runtime gate over the contracts
 *  vocabulary (D-192 seam 10), which is itself every declared CHAT TRANSPORT plus
 *  the two that aren't one: `email` (a façade over a warehouse mail instance) and
 *  `in-app`. Seam 8 made this registry-driven so a declared vendor is enrollable
 *  at all (an unenrollable subtype can never be probed); seam 10 collapsed the
 *  local spread onto the shared const, so the type (`NotificationSubtype`), the
 *  enroll card, and this gate can no longer disagree about who exists. */
const NOTIFICATION_SUBTYPES: ReadonlySet<string> = new Set(CONTRACT_NOTIFICATION_SUBTYPES);
const CONNECTION_NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,47}$/;

const isValidKind = (k: unknown): k is ConnectionKind =>
  typeof k === 'string' && VALID_KINDS.has(k);

const ensureKind = (where: string, k: unknown): ConnectionKind => {
  if (!isValidKind(k)) {
    throw new RpcError(
      'bad_request',
      `${where}: invalid kind '${String(k)}' (expected mcp / api / notification)`,
    );
  }
  return k;
};

const ensureName = (where: string, name: unknown): string => {
  if (typeof name !== 'string' || !name.trim()) {
    throw new RpcError('bad_request', `${where}: name is required`);
  }
  return name;
};

const ensureEnrollmentName = (where: string, name: unknown): string => {
  const n = ensureName(where, name).trim();
  if (!CONNECTION_NAME_REGEX.test(n)) {
    throw new RpcError(
      'bad_request',
      `${where}: name must be lowercase letters, digits, or dashes (1-48 chars)`,
    );
  }
  return n;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const ensureRecordArgs = (
  where: string,
  args: unknown,
): Record<string, unknown> => {
  if (!isRecord(args)) {
    throw new RpcError('bad_request', `${where}: args must be an object`);
  }
  return args;
};

const ensureConfig = (
  where: string,
  config: unknown,
): Record<string, unknown> => {
  if (!isRecord(config)) {
    throw new RpcError('bad_request', `${where}: config must be an object`);
  }
  return config;
};

/** D-192 M4c — reject a malformed messenger `match_patterns` at the write
 *  boundary. Subtype-agnostic (any connection declaring the field gets it —
 *  today only messenger connections do): the message→commitment funnel reads
 *  this field, and while the M2 matcher fail-closes per bad pattern (a typo
 *  just never matches), surfacing the problems HERE turns a silent no-match
 *  into an immediate, actionable enroll/update error. Absent field ⇒ no-op. */
/** D-234 § 234.1 — refuse a `peer_admission` map that stores a value the resolver
 *  will not recognize.
 *
 *  ⛔⛔ THIS IS THE FENCE `resolveExchangeAdmission` SAYS SHOULD EXIST AND DID NOT.
 *  That resolver answers an unrecognized value with `auto_accept` deliberately —
 *  correct at dispatch, because refusing there would break exchanges the owner
 *  already admitted through a contract, a grant and an installed recipe. It points
 *  upstream for the real check: *"the fences that fail CLOSED are upstream, where
 *  admission is actually decided."* ⇒ **For this field the upstream fence was
 *  missing entirely**, so `'Refuse'`, `'deny'` or `'ASK'` stored cleanly and then
 *  resolved to `auto_accept` — the owner's intended refusal silently inverted into
 *  acceptance, with no error anywhere.
 *
 *  ⚠ NOTHING ABOUT DISPATCH CHANGES. A value already stored still resolves exactly
 *  as before; this only decides what may be written. That split is deliberate: the
 *  interop argument for the permissive resolver is sound and its tests encode it.
 *
 *  🔑 The failure mode this closes is the one a closed vocabulary always has when
 *  it is keyed by a free-form record — it matches its own type and still lies. */
const ensureValidPeerAdmission = (
  where: string,
  config: Record<string, unknown>,
): void => {
  const bad = invalidExchangeAdmissionEntries(config[MCP_PEER_ADMISSION_CONFIG_KEY]);
  if (bad.length === 0) return;
  throw new RpcError(
    'bad_request',
    `${where}: ${MCP_PEER_ADMISSION_CONFIG_KEY} has ${bad.length === 1 ? 'an entry' : 'entries'} `
    + `this server will not honour: ${bad.join(', ')}. `
    + `Values are case-sensitive and must be one of auto_accept, ask, refuse. `
    + `Storing anything else would resolve to auto_accept at dispatch — the opposite `
    + `of a restriction — so it is refused here instead.`,
  );
};

const ensureValidMatchPatterns = (where: string, config: Record<string, unknown>): void => {
  const raw = config[MESSAGE_MATCH_CONFIG_KEY];
  if (raw === undefined) return;
  if (!Array.isArray(raw)) {
    throw new RpcError('bad_request', `${where}: ${MESSAGE_MATCH_CONFIG_KEY} must be an array`);
  }
  const problems = validateMessageMatchPatterns(raw as MessageMatchPattern[]);
  if (problems.length > 0) {
    throw new RpcError(
      'bad_request',
      `${where}: invalid ${MESSAGE_MATCH_CONFIG_KEY} — ${problems.join('; ')}`,
    );
  }
};

/** D-192 M4c-UI — parse a connection row's `config_json` into a plain object.
 *  Tolerant: a malformed / non-object `config_json` yields `{}`. */
const parseStoredConfig = (config_json: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(config_json);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* malformed → empty config */
  }
  return {};
};

/** D-192 M4c-UI — parse a connection row's stored `match_patterns`. Tolerant:
 *  a malformed config / absent field / non-array all yield `[]` (the funnel
 *  treats that as "no triggers"). The array is RAW — validated at write time
 *  (`ensureValidMatchPatterns`). Backs the `getMatchPatterns` read. */
const readStoredMatchPatterns = (config_json: string): MessageMatchPattern[] => {
  const raw = parseStoredConfig(config_json)[MESSAGE_MATCH_CONFIG_KEY];
  return Array.isArray(raw) ? (raw as MessageMatchPattern[]) : [];
};

/** Config keys a `patch.config` MUST NOT SILENTLY DROP.
 *
 *  A generic `update` replaces `config_json` wholesale, and every client
 *  rebuilds `patch.config` from its FORM SCHEMA — so any key the schema has no
 *  field for is absent from every patch that connection will ever receive. The
 *  key is not omitted because the owner cleared it; it is omitted because the
 *  editor could not see it.
 *
 *  ⛔⛔ THE ORIGINAL LIST READ AS "KEYS STRIPPED FROM `ConnectionView`" AND
 *  THAT DESCRIBED ONE CAUSE, NOT THE RULE. D-192's members are stripped from
 *  the view, so they are un-re-sendable and must be carried; the Discord
 *  `public_key` was already smuggled into `CONNECTION_INBOUND_SECRET_FIELDS`
 *  *"deliberately"* despite being genuinely public, purely to reach this
 *  splice — the comment there says so. That is the tell that the list's real
 *  membership test is *"would a patch drop it"*, and the view is only one way
 *  to be dropped. Naming it for a cause left the D-232 peer keys outside a list
 *  they belong in.
 *
 *  ⚠ A caller that DOES pass one of these keeps its explicit value; this
 *  carries over only what a patch omitted. */
const CONNECTION_UPDATE_PRESERVED_CONFIG_FIELDS: ReadonlyArray<string> = [
  MESSAGE_MATCH_CONFIG_KEY,
  MESSENGER_INGRESS_MODE_CONFIG_KEY,
  ...CONNECTION_INBOUND_SECRET_FIELDS,
  // ⛔⛔ D-232 § 26 / § 20.17 — THE PEER BINDING, AND LOSING IT IS SILENT AND
  // CONSEQUENTIAL. `peerConnectionForContract` resolves an inbound peer's
  // `contract_id` to the ONE mcp connection carrying this value and fires the
  // answer down it; with the value gone the resolver returns undefined, which
  // means LOCAL — the server answers ITSELF, files the run under the peer's
  // ref, and reports `succeeded`. `assertPeerContractBinding` refuses an EMPTY
  // one at enroll in those exact words, and until now the same state was one
  // ordinary edit away, because the mcp form schema (`connection-schemas/mcp.ts`:
  // name / display_name / endpoint / auth) has no field for it. So an owner who
  // renamed a peer connection — or ROTATED ITS TOKEN, which sends `config`
  // alongside `auth` on the same save — deleted their peer binding and was told
  // nothing.
  MCP_PEER_CONTRACT_CONFIG_KEY,
  // ⛔ D-234 § 234.1 — the RECEIVER'S CEILING, for the same reason and with a
  // worse failure direction: this is the owner's standing answer to *"will I
  // answer this peer at all"*, and dropping it does not fail closed — it
  // reverts to the default, quietly re-admitting a peer the owner had set to
  // `ask` or `refuse`. A security posture must not be erasable by an edit to a
  // field beside it.
  MCP_PEER_ADMISSION_CONFIG_KEY,
];

const ensureOptionalString = (
  where: string,
  field: string,
  value: unknown,
): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new RpcError(
      'bad_request',
      `${where}: ${field} must be a non-empty string when present`,
    );
  }
  return value.trim();
};

/** Optional optimistic-concurrency token emitted by the Settings list view.
 * It is row metadata, never credential material. Older clients omit it and
 * retain the pre-existing last-write-wins behavior. */
const ensureExpectedConnectionUpdatedAt = (
  where: string,
  value: unknown,
): number | undefined => {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new RpcError(
      'bad_request',
      `${where}: expected_updated_at must be a non-negative safe integer when present`,
    );
  }
  return value as number;
};

const assertConnectionEditorIsCurrent = (
  where: string,
  expectedUpdatedAt: number | undefined,
  existing: ConnectionRow,
): void => {
  if (
    expectedUpdatedAt === undefined
    || expectedUpdatedAt === existing.updated_at
  ) return;
  throw new RpcError(
    'conflict',
    'This connection changed after you opened it. Your unsaved values were not applied; reload the latest connection before saving.',
    409,
    where,
    { existing_credential_preserved: true },
  );
};

/** D-165 P3.path-picker — validate + canonicalize an optional
 *  `subresource_path`. Distinct from `ensureOptionalString`: empty /
 *  whitespace is allowed and folds to `/` (whole account) rather than
 *  throwing. Returns the canonical form when present, `undefined` when
 *  the field was omitted (so callers can preserve an existing scope on
 *  re-enroll instead of resetting). Caps raw length before
 *  canonicalization to keep pathological input out of storage. */
const ensureSubresourcePath = (
  where: string,
  value: unknown,
): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new RpcError(
      'bad_request',
      `${where}: subresource_path must be a string when present`,
    );
  }
  if (value.length > SUBRESOURCE_PATH_MAX_LEN) {
    throw new RpcError(
      'bad_request',
      `${where}: subresource_path exceeds ${SUBRESOURCE_PATH_MAX_LEN} characters`,
    );
  }
  return canonicalizeSubresourcePath(value);
};

/** granted-scopes — defensive caps on the optional vendor-granted scope
 *  list captured at enroll. OAuth scope strings are short and a vendor
 *  rarely exposes more than a handful; these just keep pathological input
 *  out of storage (same discipline as `SUBRESOURCE_PATH_MAX_LEN`). */
const GRANTED_SCOPES_MAX_COUNT = 512;
const GRANTED_SCOPE_MAX_LEN = 512;

/** granted-scopes — validate + normalize the optional vendor-granted OAuth
 *  scope list. Returns a trimmed, de-duped, NON-EMPTY array when present,
 *  or `undefined` when omitted OR empty-after-normalization. `undefined`
 *  is deliberately NOT the same as a stored empty set, for two reasons:
 *  (1) callers preserve an existing set on absent, so a re-enroll that
 *  omits the field never wipes a known set; (2) a vendor that returns no
 *  `scope` (and fails introspection) surfaces `[]` from `completeVendorOAuth`
 *  — persisting that as "granted nothing" would raise false "missing every
 *  scope" warnings, so an empty list folds to "unknown" (absent) instead.
 *  The readiness helper then treats absent as a soft hint, never a gate. */
const ensureGrantedScopes = (
  where: string,
  value: unknown,
): string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new RpcError(
      'bad_request',
      `${where}: granted_scopes must be an array of strings when present`,
    );
  }
  if (value.length > GRANTED_SCOPES_MAX_COUNT) {
    throw new RpcError(
      'bad_request',
      `${where}: granted_scopes exceeds ${GRANTED_SCOPES_MAX_COUNT} entries`,
    );
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') {
      throw new RpcError(
        'bad_request',
        `${where}: granted_scopes must be an array of strings when present`,
      );
    }
    if (raw.length > GRANTED_SCOPE_MAX_LEN) {
      throw new RpcError(
        'bad_request',
        `${where}: a granted_scopes entry exceeds ${GRANTED_SCOPE_MAX_LEN} characters`,
      );
    }
    const s = raw.trim();
    if (s === '' || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.length > 0 ? out : undefined;
};

const ensureSubtype = (
  where: string,
  kind: ConnectionKind,
  subtype: unknown,
): string | undefined => {
  if (subtype === undefined) {
    if (kind === 'api') return undefined;
    throw new RpcError(
      'bad_request',
      `${where}: subtype is required for kind '${kind}'`,
    );
  }
  if (typeof subtype !== 'string' || !subtype.trim()) {
    throw new RpcError(
      'bad_request',
      `${where}: subtype must be a non-empty string when present`,
    );
  }
  const value = subtype.trim();
  if (kind === 'mcp' && !MCP_SUBTYPES.has(value)) {
    throw new RpcError(
      'bad_request',
      `${where}: invalid mcp subtype '${value}'`,
    );
  }
  if (kind === 'notification' && !NOTIFICATION_SUBTYPES.has(value)) {
    throw new RpcError(
      'bad_request',
      `${where}: invalid notification subtype '${value}'`,
    );
  }
  return value;
};

const requireStringField = (
  where: string,
  obj: Record<string, unknown>,
  field: string,
): void => {
  const value = obj[field];
  if (typeof value !== 'string' || !value.trim()) {
    throw new RpcError(
      'bad_request',
      `${where}: auth.${field} is required for auth.type='${String(obj.type)}'`,
    );
  }
};

const requireSafeAuthNameField = (
  where: string,
  obj: Record<string, unknown>,
  field: string,
): void => {
  requireStringField(where, obj, field);
  const value = obj[field] as string;
  if (PROTOTYPE_SENSITIVE_KEYS.has(value)) {
    throw new RpcError(
      'bad_request',
      `${where}: auth.${field} cannot be a reserved object key`,
    );
  }
};

/** OAuth refreshes POST credential material to this owner-configured
 * destination. Shape validation alone is insufficient: the RPC boundary must
 * reject plaintext, parser shorthand, and embedded userinfo before a row can
 * persist them. */
const requireOAuthEndpointField = (
  where: string,
  obj: Record<string, unknown>,
  field: 'token_endpoint',
): void => {
  requireStringField(where, obj, field);
  if (!isValidOAuthEndpointUrl(obj[field])) {
    throw new RpcError(
      'bad_request',
      `${where}: auth.${field} must be a complete HTTPS URL with no embedded username or password and no URL fragment`,
    );
  }
};

const ensureOptionalStringField = (
  where: string,
  obj: Record<string, unknown>,
  field: string,
): void => {
  const value = obj[field];
  if (value !== undefined && typeof value !== 'string') {
    throw new RpcError(
      'bad_request',
      `${where}: auth.${field} must be a string when present`,
    );
  }
};

const ensureOptionalNumberField = (
  where: string,
  obj: Record<string, unknown>,
  field: string,
): void => {
  const value = obj[field];
  if (value !== undefined && typeof value !== 'number') {
    throw new RpcError(
      'bad_request',
      `${where}: auth.${field} must be a number when present`,
    );
  }
};

const ensureOptionalTokenAuthStyleField = (
  where: string,
  obj: Record<string, unknown>,
): void => {
  const value = obj.token_auth_style;
  if (value === undefined) return;
  if (value !== 'body' && value !== 'basic') {
    throw new RpcError(
      'bad_request',
      `${where}: auth.token_auth_style must be 'body' | 'basic' when present`,
    );
  }
};

/** ⛔ Auth types only the `api` adapter can apply, refused on every other kind.
 *
 *  `VALID_AUTH_TYPES` is DERIVED from `CONNECTION_AUTH_TYPES`, which is what
 *  keeps the vocabulary from drifting — but it also means a new member becomes
 *  enrollable on every kind the moment it is added. An `mcp` or `notification`
 *  row carrying one of these would enroll green and then fail on every use:
 *  neither adapter can sign or write a JSON request body, and both refuse
 *  unknown auth shapes at dispatch. Refusing at enroll turns that into an
 *  answerable error.
 *
 *  ⚠ `body_field` joined for the same reason and one more: its injection lives
 *  entirely in the api adapter's `injectAuth`, so an mcp row would carry a
 *  credential nothing would ever send — a connection that looks configured and
 *  silently authenticates as nobody.
 *
 *  ⚠ Called on the UPDATE path too, for the reason the messenger gate beside it
 *  records: otherwise a row enrolls as `bearer` and is patched into the
 *  unusable shape through the back door. */
const API_ONLY_AUTH_TYPES: ReadonlySet<ConnectionAuth['type']> = new Set([
  'managed_oauth', // D-322 — requires the native API proxy transport.
  'request_signature',
  'body_field',
]);

const ensureSigningAuthKind = (
  where: string,
  kind: ConnectionKind,
  auth: ConnectionAuth | undefined,
): void => {
  if (auth === undefined || !API_ONLY_AUTH_TYPES.has(auth.type) || kind === 'api') return;
  throw new RpcError(
    'bad_request',
    `${where}: auth.type '${auth.type}' is only valid on an api connection (got ${kind})`,
  );
};

/** D-418: `env` is handed to a program when Recued starts it, so only a local
 *  program can use it. On any other connection the value would be saved and never
 *  sent: a connection that looks signed in and isn't. Runs wherever
 *  `ensureSigningAuthKind` does, for the reason given there. */
const ensureProgramAuth = (
  where: string,
  kind: ConnectionKind,
  subtype: string | undefined,
  auth: ConnectionAuth | undefined,
): void => {
  if (auth?.type !== 'env' || (kind === 'mcp' && subtype === 'stdio')) return;
  throw new RpcError(
    'bad_request',
    `${where}: auth.type 'env' is only valid on a local program (an mcp connection of subtype stdio)`,
  );
};

/** D-443 — a key the account hands out itself comes from the account's own address, so nobody has to name
 *  that address, and another one named here counts for nothing. Refuses an address that is not the service's. */
const atAccountAddress = (where: string, kind: ConnectionKind, config: unknown, auth: unknown): unknown => {
  if (kind !== 'api' || !isRecord(config) || !isRecord(auth) || auth.type !== 'oauth2_client_credentials') return auth;
  try {
    const source = accountKeySource(config.vendor, config.base_url);
    return source === undefined ? auth : { ...auth, token_endpoint: source.token_endpoint };
  } catch (error) { throw new RpcError('bad_request', `${where}: ${(error as Error).message}`); }
};

const ensureAuth = (where: string, auth: unknown, allowSavedAppOrigin = false): ConnectionAuth => {
  if (!isRecord(auth) || typeof auth.type !== 'string') {
    throw new RpcError(
      'bad_request',
      `${where}: auth is required (with discriminant type)`,
    );
  }
  if (!VALID_AUTH_TYPES.has(auth.type)) {
    throw new RpcError(
      'bad_request',
      `${where}: unsupported auth.type '${auth.type}'`,
    );
  }
  switch (auth.type) {
    case 'managed_oauth':
      requireStringField(where, auth, 'broker_profile_id');
      requireStringField(where, auth, 'integration_id');
      requireStringField(where, auth, 'connection_id');
      requireStringField(where, auth, 'target_origin');
      if (!Array.isArray(auth.requested_scopes) || auth.requested_scopes.some((scope) => typeof scope !== 'string')) {
        throw new RpcError('bad_request', `${where}: managed OAuth requested_scopes must be a list of strings`);
      }
      if (auth.required_scopes !== undefined && (!Array.isArray(auth.required_scopes) || auth.required_scopes.length > 256
        || auth.required_scopes.some(scope => typeof scope !== 'string' || scope.length > 2048))) {
        throw new RpcError('bad_request', `${where}: managed OAuth required_scopes must be a bounded list of strings`);
      }
      if (auth.imported !== undefined && auth.imported !== true) {
        throw new RpcError('bad_request', `${where}: managed OAuth imported must be true when present`);
      }
      break;
    case 'none':
      break;
    case 'bearer':
      requireStringField(where, auth, 'token');
      ensureOptionalStringField(where, auth, 'app_token');
      break;
    case 'basic':
      requireStringField(where, auth, 'username');
      requireStringField(where, auth, 'password');
      break;
    case 'header': {
      const res = validateHeaderAuthEntries((auth as Record<string, unknown>).headers);
      if (!res.ok) {
        throw new RpcError(
          'bad_request',
          `${where}: auth.headers ${describeHeaderAuthIssue(res.issue)}`,
        );
      }
      break;
    }
    case 'query':
      requireSafeAuthNameField(where, auth, 'param_name');
      requireStringField(where, auth, 'value');
      break;
    // ⚠ Not compiler-forced — this switch has no exhaustiveness guard, so an
    // unvalidated member enrolls cleanly and fails at every dispatch instead of
    // at the form. Same shape rules as `header`; the shared walker in contracts
    // is the single authority for both.
    case 'body_field': {
      const res = validateBodyFieldAuthEntries((auth as Record<string, unknown>).fields);
      if (!res.ok) {
        throw new RpcError(
          'bad_request',
          `${where}: auth.fields ${describeBodyFieldAuthIssue(res.issue)}`,
        );
      }
      break;
    }
    // The same note as `body_field` above: nothing makes the compiler ask for this.
    case 'env': {
      const res = validateEnvAuthEntries((auth as Record<string, unknown>).variables);
      if (!res.ok) {
        throw new RpcError(
          'bad_request',
          `${where}: auth.variables ${describeEnvAuthIssue(res.issue)}`,
        );
      }
      break;
    }
    case 'request_signature':
      requireStringField(where, auth, 'api_key');
      requireStringField(where, auth, 'secret_key');
      // ⛔ The scheme must be one this build can actually produce. An unknown
      // name would enroll cleanly and then fail on every call, which turns a
      // typo into a dead connection instead of a rejected form.
      if (!isConnectionSigningScheme((auth as Record<string, unknown>).scheme)) {
        throw new RpcError(
          'bad_request',
          `${where}: auth.scheme must be one of ${CONNECTION_SIGNING_SCHEMES.join(', ')}`,
        );
      }
      break;
    case 'oauth2_refresh':
      requireStringField(where, auth, 'refresh_token');
      if (auth.permission_cleanup_pending !== undefined) throw new RpcError('bad_request', 'Permission cleanup pauses are managed by Recued. Resume the saved cleanup.');
      if (auth.saved_oauth_app !== undefined && !allowSavedAppOrigin) throw new RpcError('bad_request', 'Saved app origins are recorded by Recued. Select the app separately.');
      if (auth.native_credential_id !== undefined && (typeof auth.native_credential_id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(auth.native_credential_id))) {
        throw new RpcError('bad_request', `${where}: native credential identity must be server-issued`);
      }
      if (auth.required_scopes !== undefined) {
        if (!Array.isArray(auth.required_scopes) || auth.required_scopes.length > 256
          || auth.required_scopes.some(scope => typeof scope !== 'string' || !scope.trim() || scope.length > 2048 || /[\r\n\0]/.test(scope))) {
          throw new RpcError('bad_request', `${where}: required_scopes must be a bounded list of scope names`);
        }
      }
      requireStringField(where, auth, 'client_id');
      requireOAuthEndpointField(where, auth, 'token_endpoint');
      ensureOptionalStringField(where, auth, 'client_secret');
      ensureOptionalTokenAuthStyleField(where, auth);
      ensureOptionalStringField(where, auth, 'current_access_token');
      ensureOptionalNumberField(where, auth, 'expires_at');
      break;
    case 'oauth2_client_credentials':
      requireStringField(where, auth, 'client_id');
      requireStringField(where, auth, 'client_secret');
      requireOAuthEndpointField(where, auth, 'token_endpoint');
      if (auth.token_header !== undefined) throw new RpcError('bad_request', `${where}: auth.token_header is set by Recued`);
      ensureOptionalTokenAuthStyleField(where, auth);
      ensureOptionalStringField(where, auth, 'scope');
      ensureOptionalStringField(where, auth, 'current_access_token');
      ensureOptionalNumberField(where, auth, 'expires_at');
      break;
    // D-218 — two required fields and no endpoint. ⚠ The session URLs derive
    // from the connection's `base_url` (§ 7.5b), so there is deliberately
    // nothing here to validate as a destination; the tokens are optional
    // because a freshly enrolled row has not exchanged yet. ⛔ No `expires_at`
    // — the protocol supplies no expiry and calls its tokens opaque, so storing
    // a number would be inventing one (§ 7.5a).
    case 'atproto_session':
      requireStringField(where, auth, 'identifier');
      requireStringField(where, auth, 'app_password');
      ensureOptionalStringField(where, auth, 'current_access_token');
      ensureOptionalStringField(where, auth, 'refresh_token');
      break;
  }
  return currentConnectionAuth(auth as unknown as ConnectionAuth);
};

/** D-192 CORE #6 make-live — a chat-transport connection must carry a credential
 *  the send path can actually use.
 *
 *  `ensureAuth` above validates an auth SHAPE in isolation (is a `bearer` well
 *  formed?). It cannot ask the only question that matters here — is this shape one
 *  the SUBTYPE can deliver with? — because it never sees the subtype. So the two
 *  passed each other, and `{kind: 'notification', subtype: 'slack', auth: {type:
 *  'oauth2_refresh', …}}` enrolled cleanly over rpc: it then probed GREEN (the
 *  prober reads `current_access_token` through `resolveBearerAccessToken`),
 *  reported READY (the readiness probe only checks the row exists), and silently
 *  dropped every send, because the credential resolver behind notify / ask /
 *  close-ask / turn / live-control returned null for any non-bearer shape.
 *
 *  Enrollment is the ONLY place this can fail loudly. Downstream is a best-effort
 *  notification fan-out that swallows errors by contract — that is exactly why the
 *  failure was silent — so the fix has to land before the row exists, not after.
 *
 *  Scoped to declared chat transports on purpose. `email` (a façade over a
 *  warehouse mail instance) and `in-app` (the broadcast bus) carry no messenger
 *  send path to be incompatible with, so they keep their own auth rules and are
 *  waved through untouched. */
const ensureMessengerAuthDeliverable = (
  where: string,
  subtype: string | undefined,
  auth: ConnectionAuth,
): void => {
  if (subtype === undefined) return;
  const declaration = getMessengerVendorDeclaration(subtype);
  if (declaration === null) return;
  // Non-empty by construction — the messenger registry's boot check refuses to
  // declare a vendor whose auth kind has no deliverable shape.
  const allowed = MESSENGER_AUTH_KIND_CONNECTION_TYPES[declaration.auth];
  if (allowed.includes(auth.type)) return;
  throw new RpcError(
    'bad_request',
    `${where}: a ${declaration.display_name} connection must use auth.type ` +
      `${allowed.map((t) => `'${t}'`).join(' or ')} (got '${auth.type}') — ` +
      'it sends with a bot token, so another credential shape would enroll, ' +
      'report healthy, and then silently never deliver a message.',
  );
};

/** Persist one explicit ingress mode on every messenger write. Current forms
 *  submit the local-first default; older clients that omit the new field keep
 *  webhook behavior. An explicit invalid value fails closed. */
const normalizeMessengerIngressConfig = (
  where: string,
  subtype: string | undefined,
  config: Record<string, unknown>,
  existingConfig?: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  if (subtype === undefined) return config;
  const declaration = getMessengerVendorDeclaration(subtype);
  if (declaration === null) return config;
  let selected = config[MESSENGER_INGRESS_MODE_CONFIG_KEY];
  if (selected === undefined) {
    // An omitted field is an older-client request. Preserve webhook behavior
    // and persist it explicitly; current UI clients always submit the local
    // declaration default from their first select option.
    selected = resolveMessengerConnectionIngressMode(declaration, existingConfig ?? {});
  }
  if (!messengerVendorSupportsIngressMode(declaration, selected)) {
    throw new RpcError(
      'bad_request',
      `${where}: config.${MESSENGER_INGRESS_MODE_CONFIG_KEY} must be one of `
        + declaration.ingress.supported_modes.map((mode) => `'${mode}'`).join(' or '),
    );
  }
  return { ...config, [MESSENGER_INGRESS_MODE_CONFIG_KEY]: selected };
};

/** Slack Socket Mode needs an app-level `xapp-…` token in addition to the bot
 *  token used for messages. Keep it in encrypted auth, never plaintext config. */
const ensureMessengerIngressCredentials = (
  where: string,
  subtype: string | undefined,
  config: Readonly<Record<string, unknown>>,
  auth: ConnectionAuth,
): void => {
  if (subtype !== 'slack') return;
  const declaration = getMessengerVendorDeclaration(subtype);
  if (declaration === null) return;
  if (resolveMessengerConnectionIngressMode(declaration, config) !== 'socket') return;
  if (
    auth.type !== 'bearer'
    || typeof auth.app_token !== 'string'
    || auth.app_token.trim().length === 0
  ) {
    throw new RpcError(
      'bad_request',
      `${where}: Slack Socket Mode requires auth.app_token (an app-level xapp token with connections:write)`,
    );
  }
};

/** A current client that explicitly selects webhook mode must provide (or, on
 * update, preserve) that vendor's verification material. Legacy callers that
 * omit `ingress_mode` retain their historical acceptance path, while runtime
 * health still reports an old incomplete row as invalid. */
const ensureMessengerWebhookVerificationMaterial = (
  where: string,
  subtype: string | undefined,
  config: Readonly<Record<string, unknown>>,
): void => {
  if (subtype === undefined) return;
  const declaration = getMessengerVendorDeclaration(subtype);
  if (
    declaration === null
    || resolveMessengerConnectionIngressMode(declaration, config) !== 'webhook'
  ) return;
  const field = declaration.ingress.secret_field;
  if (
    field === undefined
    || typeof config[field] !== 'string'
    || (config[field] as string).trim().length === 0
  ) {
    throw new RpcError(
      'bad_request',
      `${where}: webhook mode requires config.${field ?? 'verification_material'}`,
    );
  }
};

export const handleConnectionList = async (
  deps: ConnectionRpcDeps,
  args: { kind?: ConnectionKind } | void,
): Promise<{
  connections: ConnectionView[];
  credential_rotation_safe_stops?: ConnectionCredentialRotationSafeStopSummary[];
  credential_post_safe_stop_verifications?:
    ConnectionCredentialPostSafeStopVerificationSummary[];
}> => {
  const a = args === undefined
    ? {}
    : ensureRecordArgs('collection.connection.list', args);
  if (a.kind !== undefined && !isValidKind(a.kind)) {
    throw new RpcError(
      'bad_request',
      `collection.connection.list: invalid kind '${String(a.kind)}'`,
    );
  }
  const rows = a.kind ? deps.store.list({ kind: a.kind }) : deps.store.list();
  const boundPackSlugsForConnection = deps.boundPackSlugsForConnection;
  const defaultPackSlugsForConnection = deps.defaultPackSlugsForConnection;
  const packHoldersForConnection = deps.packHoldersForConnection;
  // D-192 S5 — resolve the live merged registry once per list call (built-ins +
  // installed packs). Unwired (dbless) → the engagement stamp is skipped.
  const engagementRegistry = deps.resolveVendorRegistry?.();
  const listedKey = deps.getEncryptionKey?.();
  const canReadAuthType = deps.getEncryptionKey === undefined || listedKey !== null;
  // ⚠ Resolved ONCE for the whole list, not per row: it is an app-side scan of
  // the audit log, and doing it per connection would turn a Settings page render
  // into N scans. Absent audit log ⇒ empty ⇒ every binding reports `unheard`,
  // which is the honest answer when there is no traffic record to consult.
  const heardContractIds = deps.auditLog === undefined
    ? []
    : await deps.auditLog.listInboundContractIds(200).catch(() => []);
  const connections = await Promise.all(rows.map(async (row) => {
      const view = connectionViewFromRow(row);
      // Settings-only, non-secret revision. Keep it out of the shared resolver
      // projection so recipes cannot accidentally depend on storage metadata.
      view.updated_at = row.updated_at;
      if (canReadAuthType) {
        try {
          const auth = await decodeAuthFromStorage(
            row.auth_ciphertext,
            { kind: row.kind, name: row.name },
            deps.getEncryptionKey === undefined
              ? undefined
              : () => listedKey as Uint8Array,
          );
          view.auth_type = auth.type;
          if (auth.type === 'managed_oauth') {
            // D-322 — non-secret references let Settings reconnect the SAME account.
            const { authorization_receipt: ignored, ...references } = auth; void ignored;
            view.managed_oauth = references;
          }
          // D-418: what the program is given, by name. The owner can't see a
          // saved value, and needs the name to replace one.
          if (auth.type === 'env') view.env_names = auth.variables.map(({ env_name }) => env_name);
        } catch {
          // Keep a corrupt/legacy row visible. Omitting auth_type makes pack
          // reuse matching fail closed instead of guessing from the endpoint.
        }
      }
      // D-194 #6 — stamp the connection-precise "Used by packs" set from the
      // grant store (api rows only — pack grants are on api connections). The
      // resolver-shared `connectionViewFromRow` never sets this; it lives only on
      // the list response. Unwired (dbless) → left off → the UI falls back to
      // vendor-match.
      if (boundPackSlugsForConnection !== undefined && view.kind === 'api') {
        view.bound_pack_slugs = boundPackSlugsForConnection(view.name);
      }
      if (defaultPackSlugsForConnection !== undefined && view.kind === 'api') {
        view.default_for_pack_slugs = defaultPackSlugsForConnection(view.name);
      }
      if (packHoldersForConnection !== undefined && view.kind === 'api') {
        view.pack_holders = packHoldersForConnection(view.name);
      }
      // D-192 S5 — stamp whether this connection's vendor declares engagement
      // entities (api rows only) so the UI can show the engagement-health toggle
      // for a pack-declared CRM too, not just the built-in hubspot/salesforce.
      // `view.vendor` is the flattened `config.vendor`; a vendor-less row → false.
      // ⛔⛔ D-232 § 22 — PROJECT HEALTH. `health_json` is a
      // CONNECTION_VIEW_RESERVED_FIELD, so it is stripped from the view and
      // nothing re-added a parsed form: `collection.connection.list` has never
      // returned health at all. That made the field invisible to every consumer
      // — the Settings panel, a fail-fast gate, and the two-server drive, which
      // read `(none)` and reported "real traffic does not write health" while the
      // server log showed it writing it three times.
      // 🔑 A WRITE NOBODY CAN READ IS INDISTINGUISHABLE FROM NO WRITE. The whole
      // § 22 loop looked broken for exactly this reason.
      // ⚠ `effectiveConnectionHealth` decays a stale `ok` to `unknown` — an
      // observation from an hour ago is not a claim about now. Failures do NOT
      // decay: an unreachable peer does not become "maybe fine" by being ignored.
      const storedHealth = ((): ConnectionHealth | undefined => {
        if (row.health_json === undefined || row.health_json === null) return undefined;
        try {
          const parsed: unknown = JSON.parse(row.health_json);
          return isRecord(parsed) ? (parsed as unknown as ConnectionHealth) : undefined;
        } catch {
          return undefined;
        }
      })();
      // ⛔⛔ D-232 § 27 — THE HANDSHAKE. A declared `peer_contract_id` is only
      // confirmable by the peer CALLING, so this compares the binding against
      // the contracts this server has actually been called by. It catches the
      // one mistake enroll-time validation structurally cannot: a BACKWARDS
      // binding is non-empty, unique and well-formed, so nothing local tells it
      // from a correct one — and it silently routes that peer's answers LOCAL,
      // making the server answer itself and report success.
      if (view.kind === 'mcp') {
        const declared = (() => {
          try {
            const cfg = JSON.parse(row.config_json ?? '{}') as Record<string, unknown>;
            const v = cfg[MCP_PEER_CONTRACT_CONFIG_KEY];
            return typeof v === 'string' ? v : undefined;
          } catch { return undefined; }
        })();
        const diagnosis = diagnosePeerBinding(declared, heardContractIds);
        if (diagnosis !== undefined) view.peer_binding = diagnosis;
      }
      if (storedHealth !== undefined) {
        view.health = {
          ...storedHealth,
          status: effectiveConnectionHealth(storedHealth, Date.now()),
        };
      }
      if (engagementRegistry !== undefined && view.kind === 'api') {
        const vendor = typeof view.vendor === 'string' ? view.vendor : '';
        view.supports_engagement_health = vendorHasEngagement(vendor, engagementRegistry);
      }
      return view;
    }));
  const safeStopRows = deps.store.listCredentialRotationSafeStops?.(
    a.kind === undefined ? {} : { kind: a.kind as ConnectionKind },
  ) ?? [];
  const credentialRotationSafeStops = safeStopRows.flatMap((attempt) => {
    const safeStop = credentialSafeStopFromAttempt(attempt);
    return safeStop === null
      ? []
      : [{ kind: attempt.kind, name: attempt.name, ...safeStop }];
  });
  const acknowledgedSafeStopRows =
    deps.store.listAcknowledgedCredentialRotationSafeStops?.(
      a.kind === undefined ? {} : { kind: a.kind as ConnectionKind },
    );
  const rowByKey = new Map(rows.map((row) => [
    connectionRowKey(row.kind, row.name),
    row,
  ]));
  const viewByKey = new Map(connections.map((connection) => [
    connectionRowKey(connection.kind, connection.name),
    connection,
  ]));
  const credentialPostSafeStopVerifications = acknowledgedSafeStopRows
    ?.flatMap((attempt): ConnectionCredentialPostSafeStopVerificationSummary[] => {
      const acknowledgedAt = attempt.safe_stop_acknowledged_at;
      const pending = (): ConnectionCredentialPostSafeStopVerificationSummary[] => [{
        kind: attempt.kind,
        name: attempt.name,
        status: 'pending',
        acknowledged_at: acknowledgedAt,
      }];
      const key = connectionRowKey(attempt.kind, attempt.name);
      const row = rowByKey.get(key);
      const view = viewByKey.get(key);
      if (row === undefined || view === undefined) return [];
      const currentRow = deps.store.get(attempt.kind, attempt.name);
      if (
        currentRow === null
        || connectionRowFingerprint(currentRow)
          !== connectionRowFingerprint(row)
      ) {
        // Auth-type projection above is asynchronous. A connection can change
        // while that decryption is in flight, so recheck the complete durable
        // row before an old success clears work or an old rejection targets a
        // correction. A later list will project the new row exactly.
        return pending();
      }
      let health: ConnectionHealth | null = null;
      let exactPostSafeStopLineage = false;
      try {
        const parsed: unknown = JSON.parse(row.health_json ?? 'null');
        if (
          isRecord(parsed)
          && (
            parsed.status === 'ok'
            || parsed.status === 'auth_failed'
            || parsed.status === 'unreachable'
            || parsed.status === 'unknown'
          )
          && typeof parsed.last_probed_at === 'number'
          && Number.isSafeInteger(parsed.last_probed_at)
          && parsed.last_probed_at >= 0
        ) {
          health = parsed as unknown as ConnectionHealth;
          const lineage = parsed.post_safe_stop_verification;
          exactPostSafeStopLineage = isRecord(lineage)
            && lineage.acknowledged_at === acknowledgedAt
            && lineage.lineage_hash
              === credentialSafeStopAcknowledgementToken(attempt)
            && lineage.connection_updated_at === row.updated_at;
        }
      } catch {
        // A malformed/legacy health snapshot means the promised check is still
        // pending; it never becomes a fabricated success or rejection.
      }
      if (health === null || !exactPostSafeStopLineage) {
        return pending();
      }
      if (health.status === 'ok') return [];
      const correction = health.status === 'auth_failed'
        && view.auth_type !== undefined
        ? connectionCredentialRejectionCorrection(view.auth_type)
        : null;
      return [{
        kind: attempt.kind,
        name: attempt.name,
        status: health.status,
        acknowledged_at: acknowledgedAt,
        checked_at: health.last_probed_at!,
        connection_updated_at: row.updated_at,
        ...(correction !== null
          ? { credential_correction: correction }
          : {}),
      }];
    });
  return {
    connections,
    ...(credentialRotationSafeStops.length > 0
      ? { credential_rotation_safe_stops: credentialRotationSafeStops }
      : {}),
    ...(credentialPostSafeStopVerifications !== undefined
      ? {
          credential_post_safe_stop_verifications:
            credentialPostSafeStopVerifications,
        }
      : {}),
  };
};

/** D-192 CORE #5e — SharePoint site→drive auto-resolution at enroll. A no-op for
 *  everything except a `sharepoint` connection that supplied a `config.site_url`
 *  but no `config.drive_id`: it refreshes the just-granted OAuth token ONCE (to
 *  obtain a Graph access token — Microsoft ROTATES the refresh token on refresh,
 *  so the caller MUST persist the returned auth, never the pre-refresh one) and
 *  resolves the site's default document-library drive id. Returns the config with
 *  `drive_id` filled + the auth to persist; throws a `bad_request` the dialog
 *  surfaces (missing target / auth failure / bad URL / missing Sites.Read.All /
 *  site not found). Vendor-gated, so no other enroll pays a network round-trip. */
const maybeResolveSharePointDrive = async (
  config: Record<string, unknown>,
  auth: ConnectionAuth,
  deps: ConnectionRpcDeps,
  now: () => number,
): Promise<{ config: Record<string, unknown>; auth: ConnectionAuth }> => {
  if (config.vendor !== 'sharepoint') return { config, auth };
  const siteUrl = typeof config.site_url === 'string' ? config.site_url.trim() : '';
  const hasDriveId = typeof config.drive_id === 'string' && config.drive_id.trim() !== '';
  // An explicit drive_id (the advanced override) wins — no resolution, no network.
  if (hasDriveId) return { config, auth };
  if (siteUrl === '') {
    throw new RpcError(
      'bad_request',
      'collection.connection.enroll: a SharePoint connection needs either a site URL (config.site_url) or a document library drive ID (config.drive_id).',
    );
  }
  if (auth.type !== 'oauth2_refresh') {
    throw new RpcError(
      'bad_request',
      "collection.connection.enroll: resolving a SharePoint library from a site URL needs the Microsoft OAuth connection (auth.type 'oauth2_refresh').",
    );
  }
  const fetchImpl = deps.resolveFetch ?? fetch;
  // Refresh once for a Graph access token. The rotated refresh token comes back
  // on `fresh` — we persist THAT (returned below), so the pre-refresh token
  // (which Microsoft may now invalidate) is never the one we store.
  let fresh: ConnectionAuth;
  try {
    fresh = await refreshOAuth2(auth, fetchImpl, now);
  } catch (e) {
    throw new RpcError(
      'bad_request',
      `collection.connection.enroll: couldn't authenticate to Microsoft Graph to resolve the SharePoint library (${e instanceof Error ? e.message : String(e)}) — reconnect the account and retry.`,
    );
  }
  const token = fresh.type === 'oauth2_refresh' ? fresh.current_access_token : undefined;
  if (typeof token !== 'string' || token === '') {
    throw new RpcError(
      'bad_request',
      'collection.connection.enroll: the Microsoft OAuth refresh returned no access token for the SharePoint library resolution.',
    );
  }
  // Pin the Graph host to the trusted Microsoft Graph base (the resolver's
  // default) — deliberately do NOT read `config.base_url` here: enroll accepts
  // arbitrary config, so honoring a caller-supplied base would exfiltrate the
  // freshly-minted access token (sent as a Bearer) to an attacker host. The
  // OneDrive/SharePoint leaf likewise pins the Graph host to a constant, never
  // `config.base_url`; the resolver's `graphBase` param is a test seam only.
  const resolved = await resolveSharePointDriveId({ siteUrl, token, fetchImpl });
  if (!resolved.ok) {
    throw new RpcError('bad_request', `collection.connection.enroll: ${resolved.reason}`);
  }
  return { config: { ...config, drive_id: resolved.drive_id }, auth: fresh };
};

/** D-238 — resolve the enrolled PRINCIPAL at enrol time.
 *
 *  A no-op for everything except a `notification` connection whose messenger
 *  vendor declares `identity.principal_id_field` and whose auth is refreshable.
 *  Mirrors `maybeResolveSharePointDrive` above, including its hard-won rule:
 *  Microsoft ROTATES the refresh token on refresh, so the caller MUST persist
 *  the returned auth, never the pre-refresh one.
 *
 *  Why it belongs HERE and not in the OAuth dance: enrolment is the one place
 *  that already holds the full credential AND is about to write the row, so the
 *  value lands with no rpc shape change, no form field, and no second network
 *  round-trip added to the popup. Re-enrolling refreshes it, which is what an
 *  owner does after switching accounts.
 *
 *  BEST-EFFORT, and deliberately so. A failure here must not block enrolment:
 *  the connection still notifies and still answers by link. What it loses is
 *  TYPED answers, which fail closed on a missing principal — degraded, never
 *  unsafe. Throwing instead would make an unreachable Graph mean "you cannot
 *  add Teams at all", which is a worse trade for a field the owner never sees.
 */
const maybeResolveMessengerPrincipal = async (
  kind: ConnectionKind,
  subtype: string | undefined,
  config: Record<string, unknown>,
  auth: ConnectionAuth,
  deps: ConnectionRpcDeps,
  now: () => number,
): Promise<{ config: Record<string, unknown>; auth: ConnectionAuth }> => {
  if (kind !== 'notification' || subtype === undefined) return { config, auth };
  const declaration = getMessengerVendorDeclaration(subtype);
  const idField = declaration?.identity.principal_id_field;
  if (declaration === null || idField === undefined) return { config, auth };
  // An explicit value wins — no resolution, no network. (Nothing sets one today;
  // the branch exists so a future re-enrol cannot silently overwrite one.)
  const existing = config[MESSENGER_PRINCIPAL_CONFIG_KEY];
  if (typeof existing === 'string' && existing.trim() !== '') return { config, auth };
  if (auth.type !== 'oauth2_refresh') return { config, auth };

  const fetchImpl = deps.resolveFetch ?? fetch;
  try {
    // Refresh once for an access token, and persist the ROTATED auth.
    const fresh = await refreshOAuth2(auth, fetchImpl, now);
    const token = resolveBearerAccessToken(fresh);
    if (token === undefined || token.trim() === '') return { config, auth: fresh };
    // D-238 — CAN THIS ACCOUNT ACTUALLY USE THIS VENDOR? Asked before anything
    // else, because for Teams the answer comes apart from "is the credential
    // valid": Graph's `/me` supports a PERSONAL Microsoft account while every
    // Teams messaging API is work-or-school only. Without this a consumer
    // account consents cleanly, resolves a principal, probes green, and 403s on
    // every send — enrolled, healthy and mute.
    const capability = declaration.capability_probe;
    if (capability !== undefined) {
      let capRes: Awaited<ReturnType<typeof fetchImpl>> | null = null;
      try {
        capRes = await fetchImpl(capability.url, {
          method: 'GET',
          headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        });
      } catch {
        // Unreachable. Transient by assumption — see below.
        capRes = null;
      }
      // A DEFINITIVE no refuses enrolment, at the one point the owner can act on
      // it. 429 is excluded because throttling says nothing about capability.
      if (capRes !== null && capRes.status >= 400 && capRes.status < 500 && capRes.status !== 429) {
        throw new RpcError('bad_request', `collection.connection.enroll: ${capability.refusal}`);
      }
      // Anything else — 5xx, a network failure, a throttle — must NOT block:
      // an unreachable Graph would otherwise mean "you cannot add Teams at all".
    }

    const res = await fetchImpl(declaration.health_probe.url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
    if (!res.ok) return { config, auth: fresh };
    const body: unknown = await res.json();
    const value = body !== null && typeof body === 'object'
      ? (body as Record<string, unknown>)[idField]
      : undefined;
    if (typeof value !== 'string' || value.trim() === '') return { config, auth: fresh };
    return {
      config: { ...config, [MESSENGER_PRINCIPAL_CONFIG_KEY]: value.trim() },
      auth: fresh,
    };
  } catch (err) {
    // The capability refusal is a DECISION, not a failure — it must reach the
    // owner. Swallowing it here would restore the exact green-and-mute enrolment
    // the probe exists to prevent, and the swallow would be invisible.
    if (err instanceof RpcError) throw err;
    // Anything else: unreachable / refused. Enrolment proceeds; typed answers
    // stay refused, which is degraded rather than unsafe.
    return { config, auth };
  }
};

/** D-232 § 26 — the contract → MCP binding, checked WHERE A HUMAN CAN FIX IT.
 *
 *  `config.peer_contract_id` is how an answering recipe finds its way home: the
 *  host resolves the caller's `contract_id` to the ONE mcp connection carrying
 *  it (§ 20.17 `peerConnectionForContract`) and fires the answer down it.
 *
 *  ⛔⛔ THAT RESOLVER FAILS CLOSED BY RETURNING UNDEFINED, WHICH IS WHY THIS MUST
 *  BE CHECKED HERE. An unresolved binding does not raise — it leaves the exchange
 *  with no connection, and no connection means LOCAL. The server then answers
 *  ITSELF, files the run under the peer's ref, and reports `succeeded`. A wrong
 *  answer that reports success is the failure mode this whole substrate exists to
 *  prevent, and it is invisible at answer time.
 *
 *  Seen twice while building D-232: once from invented `ct_<peer>_for_<owner>`
 *  ids that matched nothing, and once from AMBIGUITY, where two connections
 *  claimed one contract and the resolver refused rather than guess.
 *
 *  ⇒ Both become an enroll-time refusal naming the conflict. ⚠ What is NOT
 *  checked is whether the peer actually ISSUED this id: only the peer can say,
 *  and it says so by CALLING — no query settles it from this side. So this
 *  catches what is locally checkable (empty, duplicated) and deliberately does
 *  not pretend to verify the pairing itself. */
const assertPeerContractBinding = (
  deps: { store: ConnectionStoreSqlite },
  kind: ConnectionKind,
  name: string,
  config: Record<string, unknown>,
  /** Which door is refusing. ⚠ Both doors set this field, so a hardcoded
   *  `connection.enroll` would tell an owner editing a connection to go and
   *  look at an enrollment they are not performing. */
  where: string,
): void => {
  if (kind !== 'mcp') return;
  const raw = config.peer_contract_id;
  if (raw === undefined || raw === null) return;
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new RpcError(
      'bad_request',
      `${where}: config.peer_contract_id must be a non-empty string when present — `
      + 'it is the contract this peer presents when it calls you, and an empty one silently '
      + "routes their answers back to this server instead of to them.",
    );
  }
  const bound = raw.trim();
  const clash = deps.store.list({ kind: 'mcp' }).find((row) => {
    if (row.name === name) return false;
    try {
      return (JSON.parse(row.config_json ?? '{}') as Record<string, unknown>)
        .peer_contract_id === bound;
    } catch {
      return false;
    }
  });
  if (clash !== undefined) {
    throw new RpcError(
      'bad_request',
      `${where}: peer_contract_id '${bound}' is already bound to connection `
      + `'${clash.name}'. Two connections claiming one contract makes the callback path `
      + 'ambiguous, and the resolver refuses rather than guess — which routes that peer\'s '
      + 'answers LOCAL, so this server would answer itself and report success.',
    );
  }
};

const assertEmailMailbox = (deps: ConnectionRpcDeps, kind: ConnectionKind, subtype: string | undefined, config: Record<string, unknown>): void => {
  if (kind !== 'notification' || subtype !== 'email' || !deps.mailAccountCapabilities) return;
  const caps = deps.mailAccountCapabilities(String(config.sender_mail_instance ?? ''));
  if (!caps.receive_capable || !caps.sent_lookup_capable) throw new RpcError('failed_precondition',
    'Approval and notification email requires a receiving mailbox with provider Sent access. Choose another account.', 409);
};

const ensureIfNameTaken = (value: unknown): 'refuse' | 'replace' | undefined => {
  if (value === undefined || value === 'refuse' || value === 'replace') return value;
  throw new RpcError('bad_request', "collection.connection.enroll: if_name_taken must be 'refuse' or 'replace'");
};

const assertNameIsFree = (deps: ConnectionRpcDeps, kind: ConnectionKind, name: string): void => {
  if (deps.store.get(kind, name) === null) return;
  throw new RpcError(
    'conflict',
    `You already have a connection named “${name}”. Choose another name.`,
    409,
    'collection.connection.enroll',
    { name_taken: true },
  );
};

export const handleConnectionEnroll = async (
  deps: ConnectionRpcDeps,
  args: {
    name: string;
    kind: ConnectionKind;
    subtype?: string;
    display_name: string;
    publisher_id?: string;
    config: Record<string, unknown>;
    auth: ConnectionAuth;
    oauth_app_id?: string;
    oauth_app_issuer?: import('@recued/contracts').OAuthAppIssuer;
    subresource_path?: string;
    /** granted-scopes — the vendor-granted OAuth scopes from the just-
     *  completed dance (the dialog claims them off `completeVendorOAuth`).
     *  Omitted on a non-oauth enroll or a programmatic token-refresh
     *  re-enroll → the existing set is preserved. */
    granted_scopes?: string[];
    if_name_taken?: 'refuse' | 'replace';
  },
): Promise<{
  connection: ConnectionView;
  probe?: ConnectionHealth;
  /** D-225 auto-mint — what happened to this mcp connection's generated pack.
   *  Absent for every non-mcp enroll. */
  generated_pack?: McpFirstMintOutcome;
}> => {
  const a = ensureRecordArgs('collection.connection.enroll', args);
  const name = ensureEnrollmentName('collection.connection.enroll', a.name);
  const kind = ensureKind('collection.connection.enroll', a.kind);
  const subtype = ensureSubtype('collection.connection.enroll', kind, a.subtype);
  const publisher_id = ensureOptionalString(
    'collection.connection.enroll',
    'publisher_id',
    a.publisher_id,
  );
  if (typeof a.display_name !== 'string' || !a.display_name.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.enroll: display_name is required',
    );
  }
  const ifNameTaken = ensureIfNameTaken(a.if_name_taken);
  // Before the service is called: that can renew the sign-in, and the form would be left with a used one.
  if (ifNameTaken === 'refuse') assertNameIsFree(deps, kind, name);
  const saved = deps.store.get(kind, name);
  // The connection this save updates keeps what the save leaves out. One it replaces keeps nothing.
  const existing = ifNameTaken === 'replace' ? null : saved;
  const requestedConfig = currentServiceConfig(kind, ensureConfig('collection.connection.enroll', a.config));
  const previousConfig = existing ? parseStoredConfig(existing.config_json) : undefined;
  const messengerConfig = normalizeMessengerIngressConfig(
    'collection.connection.enroll',
    subtype,
    requestedConfig,
    previousConfig,
  );
  const config = normalizeMcpConnectionTrust(kind, subtype, messengerConfig, previousConfig);
  ensureValidMatchPatterns('collection.connection.enroll', config);
  ensureValidPeerAdmission('collection.connection.enroll', config);
  assertEmailMailbox(deps, kind, subtype, config);
  let auth = ensureAuth('collection.connection.enroll', atAccountAddress('collection.connection.enroll', kind, config, a.auth));
  if (a.oauth_app_issuer !== undefined || a.oauth_app_id !== undefined) {
    if (kind !== 'api' || auth.type !== 'oauth2_refresh') throw new RpcError('bad_request','Saved OAuth apps can be used with API OAuth refresh connections.');
    const app = resolveConnectionOAuthApp({ store: deps.oauthAppConfig,issuer: a.oauth_app_issuer, app_id: a.oauth_app_id,
      client_id: auth.client_id,client_secret: auth.client_secret,token_endpoint: auth.token_endpoint });
    auth = { ...auth,...app, saved_oauth_app: { issuer: a.oauth_app_issuer as import('@recued/contracts').OAuthAppIssuer,
      id: typeof a.oauth_app_id === 'string' ? a.oauth_app_id : 'default' } };
  }
  if (auth.type === 'oauth2_refresh' && auth.native_credential_id !== undefined) throw new RpcError('bad_request', 'Native credential families are assigned by Recued.');
  ensureSigningAuthKind('collection.connection.enroll', kind, auth);
  ensureProgramAuth('collection.connection.enroll', kind, subtype, auth);
  ensureMessengerAuthDeliverable('collection.connection.enroll', subtype, auth);
  ensureMessengerIngressCredentials('collection.connection.enroll', subtype, config, auth);
  // Mail and Calendar accounts hold on to the exact sign-in they were set up with, so
  // another one in its place stops them. A broker checks its own authorization below.
  if (saved !== null && kind === 'api' && auth.type !== 'managed_oauth') {
    deps.assertCollectionUnreferenced?.(name, 'replace');
  }
  if (Object.prototype.hasOwnProperty.call(
    requestedConfig,
    MESSENGER_INGRESS_MODE_CONFIG_KEY,
  )) {
    ensureMessengerWebhookVerificationMaterial(
      'collection.connection.enroll',
      subtype,
      config,
    );
  }
  const now = deps.now?.() ?? Date.now();
  // D-192 CORE #5e — resolve a SharePoint document library's drive id from a
  // pasted `config.site_url` (a no-op for every other enroll). May refresh the
  // OAuth token (persisting the ROTATED refresh token as `effectiveAuth`) and
  // fill `config.drive_id`; on any failure it throws a `bad_request` the dialog
  // surfaces. Returns fresh objects — the original `config`/`auth` are unmutated.
  const resolvedSharePoint = await maybeResolveSharePointDrive(config, auth, deps, () => now);
  // D-238 — fill `config.principal_id` for a messenger vendor that can name its
  // signed-in user. Runs on the SharePoint result so both resolutions compose and
  // the rotated auth from either is the one that reaches the row.
  const resolvedPrincipal = await maybeResolveMessengerPrincipal(
    kind,
    subtype,
    resolvedSharePoint.config,
    resolvedSharePoint.auth,
    deps,
    () => now,
  );
  const effectiveConfig = resolvedPrincipal.config;
  assertPeerContractBinding(deps, kind, name, effectiveConfig, 'connection.enroll');
  const effectiveAuth = resolvedPrincipal.auth;
  // Preserve enrolled_at across re-enrollments — first sight wins on
  // identity, every patch refreshes updated_at. This matches the
  // `account.*` semantics pre-RIP.
  const enrolled_at = existing?.enrolled_at ?? now;
  // D-165 P3.path-picker — set the sub-resource scope. Preserve-on-absent:
  // a re-enroll that omits the field keeps the existing scope rather than
  // silently WIDENING it to `/` (a programmatic re-enroll for token
  // refresh must never broaden a permission boundary). Absent + no
  // existing → `/` (whole account). Explicit value always wins, so the
  // UI's "reset to root" (sending `/`) still works.
  const subresource_path = canonicalizeSubresourcePath(
    ensureSubresourcePath('collection.connection.enroll', a.subresource_path)
      ?? existing?.subresource_path,
  );
  // granted-scopes — capture the vendor-granted set from the dance. Preserve
  // on absent (a re-enroll for token refresh that omits the field keeps the
  // known set rather than wiping it to "unknown"); an explicit non-empty set
  // always wins, so a re-authorize that narrows scope persists the narrower
  // set. Empty/omitted normalizes to undefined → fall through to existing.
  const grantedFromArgs = ensureGrantedScopes(
    'collection.connection.enroll',
    a.granted_scopes,
  );
  let granted_scopes_json = effectiveAuth.type === 'managed_oauth'
    ? undefined // Requested broker scopes are not vendor-confirmed grants; clear stale evidence.
    : grantedFromArgs !== undefined
      ? JSON.stringify(grantedFromArgs)
      : existing?.granted_scopes_json;
  // No network check has happened yet. Do not stamp `last_probed_at` here:
  // Settings follows enrollment with the real probe rpc, and if that call is
  // interrupted the durable row must remain honestly "never probed".
  const probe: ConnectionHealth = { status: 'unknown' };
  const auth_ciphertext = await encodeAuthForStorage(
    effectiveAuth,
    { kind, name },
    deps.getEncryptionKey,
  );
  // Again: another save may have taken the name while this one waited. No await may
  // separate this from the write, and it comes before an authorization is used up.
  if (ifNameTaken === 'refuse') assertNameIsFree(deps, kind, name);
  // Verify and consume only after encryption settles. No await may separate this
  // profile/connection revision check from the synchronous storage write.
  if (effectiveAuth.type === 'managed_oauth') {
    const verified = requireManagedOAuth(deps).authorizeForSave(
      effectiveAuth, String(effectiveConfig.base_url ?? ''), name, deps.store.get(kind, name) ?? undefined,
    );
    granted_scopes_json = verified.granted_scopes === undefined ? undefined : JSON.stringify(verified.granted_scopes);
  }
  if (a.oauth_app_issuer !== undefined && auth.type === 'oauth2_refresh') {
    assertConnectionOAuthAppCurrent({ store: deps.oauthAppConfig,issuer: a.oauth_app_issuer, app_id: a.oauth_app_id,
      client_id: auth.client_id,token_endpoint: auth.token_endpoint },auth);
  }
  const row = deps.store.upsert({
    name,
    kind,
    ...(subtype !== undefined ? { subtype } : {}),
    display_name: a.display_name,
    ...(publisher_id !== undefined ? { publisher_id } : {}),
    config_json: JSON.stringify(effectiveConfig),
    auth_ciphertext,
    enrolled_at,
    updated_at: now,
    health_json: JSON.stringify(probe),
    subresource_path,
    ...(granted_scopes_json !== undefined ? { granted_scopes_json } : {}),
  });
  // R2 build step 4c.4 — a new `api` connection adds a provider that can flip
  // recipes runnable; recompute + broadcast (only `api` carries a vendor profile
  // runnability reads). Best-effort, post-commit — the broadcaster swallows.
  if (kind === 'api') deps.recipeRunnabilityBroadcast?.recomputeAndEmit();
  // D-320 phase 3 (3b) — the delete's counterpart. A deleted connection's bindings
  // stay, dormant, so setting the name up again puts it back on those packs'
  // lists; the webhook doors follow where their runs go, as they did when it was
  // deleted. They stayed closed, and every delivery was refused, until something
  // else moved them. A name on no list moves nothing.
  if (kind === 'api' && existing === null) deps.webhookDoorsMoved?.();
  // D-225 auto-mint — enrolling an mcp connection mints its pack, without a
  // second owner Save.
  //
  // ⛔ AFTER the durable upsert and NEVER ABLE TO UNDO IT. Minting needs a live
  // `tools/list`, and a server that is down at this instant must still ENROL —
  // otherwise the owner cannot save a connection to a machine that is merely
  // asleep, and the retry sweep would have nothing to walk. `firstMintGeneratedPack`
  // returns its failures rather than throwing, so this cannot reach the caller
  // as an enroll error; the outcome rides the response so the UI can say
  // "enrolled — pack pending" instead of implying a finished chain.
  //
  // ⚠ THIS ADDS A PROBE TO THE ENROLL'S LATENCY — bounded at `probeTimeoutMs`
  // (10s; `MCP_PROGRAM_START_MS` for a local program), so an unreachable
  // endpoint costs up to that before the response lands, and the response says
  // what the probe found, so that nobody has to wait for a second one.
  // Accepted rather than fire-and-forget: a mint nobody waits for has no
  // witness, and the whole point of returning `generated_pack` is that the owner
  // learns at Save time whether their pack exists. The retry sweep is what makes
  // the slow case merely slow instead of lost.
  if (kind !== 'mcp') return { connection: connectionViewFromRow(row), probe };
  const generated_pack = await firstMintGeneratedPack(deps, { kind, name });
  const checked = deps.store.get(kind, name)?.health_json;
  return {
    connection: connectionViewFromRow(row),
    probe: checked === undefined ? probe : JSON.parse(checked) as ConnectionHealth,
    generated_pack,
  };
};

export const handleConnectionUpdate = async (
  deps: ConnectionRpcDeps,
  args: {
    name: string;
    kind: ConnectionKind;
    patch: {
      display_name?: string;
      config?: Record<string, unknown>;
      auth?: ConnectionAuth;
    };
    expected_updated_at?: number;
  },
  internal: { allowCredentialCandidate?: boolean; allowManagedConsent?: boolean; managedSwitchCandidate?: true; repairReceipt?: string } = {},
): Promise<{ connection: ConnectionView }> => {
  const a = ensureRecordArgs('collection.connection.update', args);
  const name = ensureName('collection.connection.update', a.name);
  const kind = ensureKind('collection.connection.update', a.kind);
  const patch = a.patch;
  if (!isRecord(patch)) {
    throw new RpcError(
      'bad_request',
      'collection.connection.update: patch must be an object',
    );
  }
  // Credential replacement has a stricter lifecycle than ordinary metadata:
  // accepting it here would let a paired/direct caller bypass the provider
  // verification and durable-swap guarantee. Only the rotation handler may run
  // this updater against its isolated candidate store.
  // D-322 — managed replacements carry a one-use, server-verified consent receipt.
  // The receipt is checked below; ordinary credential swaps still use rotation.
  if (patch.auth !== undefined && internal.allowCredentialCandidate !== true
    && !(internal.allowManagedConsent === true && isRecord(patch.auth) && patch.auth.type === 'managed_oauth')) {
    throw new RpcError(
      'credential_verification_required',
      'Replacement credentials must be verified before they can be saved. Update your client and try again; your current credentials were not changed.',
      409,
      'collection.connection.update',
      { existing_credential_preserved: true },
    );
  }
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `collection.connection.update: no ${kind} connection named '${name}'`,
    );
  }
  const expectedUpdatedAt = ensureExpectedConnectionUpdatedAt(
    'collection.connection.update',
    a.expected_updated_at,
  );
  if (internal.allowCredentialCandidate !== true) {
    assertConnectionEditorIsCurrent(
      'collection.connection.update',
      expectedUpdatedAt,
      existing,
    );
  }
  // A revision must advance even when two writes share a millisecond or a
  // deterministic test clock. This keeps the next editor CAS meaningful.
  const now = Math.max(
    deps.now?.() ?? Date.now(),
    existing.updated_at + 1,
  );
  const display_name =
    patch.display_name !== undefined
      ? patch.display_name
      : existing.display_name;
  if (typeof display_name !== 'string' || !display_name.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.update: display_name must be non-empty when patched',
    );
  }
  if (
    patch.config !== undefined &&
    !isRecord(patch.config)
  ) {
    throw new RpcError(
      'bad_request',
      'collection.connection.update: config must be an object when patched',
    );
  }
  const editedConfig = patch.config ?? parseStoredConfig(existing.config_json);
  let auth =
    patch.auth !== undefined
      ? ensureAuth('collection.connection.update', atAccountAddress('collection.connection.update', kind, editedConfig, patch.auth),
        internal.allowCredentialCandidate === true && internal.managedSwitchCandidate === true)
      : undefined;
  ensureSigningAuthKind('collection.connection.update', kind, auth);
  ensureProgramAuth('collection.connection.update', kind, existing.subtype, auth);
  // The same gate on the patch path — otherwise a row enrolls as `bearer` and is
  // then patched to an undeliverable shape through the back door, landing in
  // exactly the green-ready-and-mute state the enroll gate exists to prevent.
  // `existing.subtype` (not a patched one): the subtype is identity, never patched.
  if (auth !== undefined) {
    ensureMessengerAuthDeliverable('collection.connection.update', existing.subtype, auth);
  }
  let config_json = existing.config_json;
  if (patch.config !== undefined) {
    // Carry over the view-STRIPPED, un-re-sendable config fields
    // (`CONNECTION_UPDATE_PRESERVED_CONFIG_FIELDS`: the messenger triggers +
    // the inbound-webhook secrets) that this patch omits — the same intent as
    // the `subresource_path` / `granted_scopes` row-field preservation below.
    // A caller that DOES pass one in `patch.config` keeps its explicit value.
    const merged: Record<string, unknown> = { ...patch.config };
    const existingConfig = parseStoredConfig(existing.config_json);
    for (const key of CONNECTION_UPDATE_PRESERVED_CONFIG_FIELDS) {
      if (merged[key] === undefined && existingConfig[key] !== undefined) {
        merged[key] = existingConfig[key];
      }
    }
    const messengerConfig = normalizeMessengerIngressConfig(
      'collection.connection.update',
      existing.subtype,
      merged,
      existingConfig,
    );
    const normalized = normalizeMcpConnectionTrust(kind, existing.subtype, messengerConfig, existingConfig);
    ensureValidMatchPatterns('collection.connection.update', normalized);
    ensureValidPeerAdmission('collection.connection.update', normalized);
    config_json = JSON.stringify(currentServiceConfig(kind, normalized));
  }
  const finalConfig = parseStoredConfig(config_json);
  assertEmailMailbox(deps, kind, existing.subtype, finalConfig);
  // D-322 — metadata edits cannot move a managed credential to another vendor.
  const editedBase = patch.config !== undefined && finalConfig.base_url !== parseStoredConfig(existing.config_json).base_url;
  const destinationAuth = auth ?? (kind === 'api' && editedBase
    ? await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey) : undefined);
  // D-443 — a key the account hands out itself: a mistyped address is refused here, not at the next run.
  if (auth === undefined) atAccountAddress('collection.connection.update', kind, finalConfig, destinationAuth);
  if (destinationAuth?.type === 'managed_oauth') {
    let origin: string;
    try { origin = new URL(String(finalConfig.base_url ?? '')).origin; }
    catch { throw new RpcError('bad_request', 'Enter a complete vendor API URL.'); }
    if (origin !== destinationAuth.target_origin) throw new RpcError('bad_request',
      'Managed OAuth is bound to its authorized vendor origin. Create another connection to use a different vendor API URL.');
  }
  // ⛔⛔ D-232 § 26 — THE SAME REFUSAL AS ENROLL, AT THE OTHER DOOR. The peer
  // binding was checked WHERE A HUMAN CAN FIX IT and that turned out to be one
  // of the two places a human sets it: `assertPeerContractBinding` was called
  // from `handleConnectionEnroll` only, so an empty or already-claimed
  // `peer_contract_id` was refused on the way in and accepted on every edit
  // afterwards — landing the row in exactly the state the enroll refusal exists
  // to prevent, described in its own message. Checked against the MERGED config
  // so the preserved-key carry-over above is what it reads, not the patch.
  assertPeerContractBinding(deps, kind, name, finalConfig, 'collection.connection.update');
  const messengerDeclaration = existing.subtype === undefined
    ? null
    : getMessengerVendorDeclaration(existing.subtype);
  if (
    patch.config !== undefined
    && Object.prototype.hasOwnProperty.call(
      patch.config,
      MESSENGER_INGRESS_MODE_CONFIG_KEY,
    )
  ) {
    ensureMessengerWebhookVerificationMaterial(
      'collection.connection.update',
      existing.subtype,
      finalConfig,
    );
  }
  if (
    existing.subtype === 'slack'
    && messengerDeclaration !== null
    && resolveMessengerConnectionIngressMode(messengerDeclaration, finalConfig) === 'socket'
  ) {
    const finalAuth = auth ?? await decodeAuthFromStorage(
      existing.auth_ciphertext,
      { kind, name },
      deps.getEncryptionKey,
    );
    ensureMessengerIngressCredentials(
      'collection.connection.update',
      existing.subtype,
      finalConfig,
      finalAuth,
    );
  }
  const auth_ciphertext =
    auth !== undefined
      ? await encodeAuthForStorage(auth, { kind, name }, deps.getEncryptionKey)
      : existing.auth_ciphertext;
  let granted_scopes_json = existing.granted_scopes_json;
  if (auth?.type === 'managed_oauth') {
    const verified = requireManagedOAuth(deps).authorizeForSave(
      auth, String(finalConfig.base_url ?? ''), name, deps.store.get(kind, name) ?? undefined,
      internal.managedSwitchCandidate ? { consume: false, switchAuthentication: true } : undefined,
    );
    granted_scopes_json = verified.granted_scopes === undefined ? undefined : JSON.stringify(verified.granted_scopes);
  }
  const row = deps.store.upsert({
    name,
    kind,
    ...(existing.subtype !== undefined ? { subtype: existing.subtype } : {}),
    display_name,
    ...(existing.publisher_id !== undefined ? { publisher_id: existing.publisher_id } : {}),
    config_json,
    auth_ciphertext,
    enrolled_at: existing.enrolled_at,
    updated_at: now,
    ...(existing.last_used_at !== undefined ? { last_used_at: existing.last_used_at } : {}),
    ...(existing.health_json !== undefined ? { health_json: existing.health_json } : {}),
    // D-165 P3.path-picker — the scope is set at enrollment and is NOT a
    // patchable field (re-scope = new connection, spec § Sub-resource
    // gating); preserve it verbatim so a config/auth patch never resets it.
    ...(existing.subresource_path !== undefined ? { subresource_path: existing.subresource_path } : {}),
    // granted-scopes — set at enroll/re-authorize, never via update; preserve
    // verbatim so a config/auth patch can't wipe the coverage set.
    ...(granted_scopes_json === undefined ? {} : { granted_scopes_json }),
  }, internal.repairReceipt ? () => deps.store.authenticationRepairHistory?.finish('managed_reauthorization', internal.repairReceipt!, { status: 'applied' }, deps.now?.() ?? Date.now()) : undefined);
  return { connection: connectionViewFromRow(row) };
};

/** D-136 P6 — derive the vendor identifier from a connection row. Used by the
 *  delete cascade (vendor-entity enrichment cleanup) AND the catalog grant rpcs
 *  (`ensureGrantableConnection`). Delegates to the shared `resolveConnectionVendor`
 *  so the grant-WRITE path and the operation-profile SEED resolve a row's vendor
 *  identically — the D-165 P3.grant migration keys `contract.grant` on the vendor's
 *  catalog slug, so a divergence would strand a grant the reseed never re-merges. */
const resolveVendorFromConnection = (
  existing: { config_json: string; subtype?: string | null } | null,
): string | undefined => (existing ? resolveConnectionVendor(existing) : undefined);

/** ⛔ An API ROOT that answers without checking the credential proves nothing
 *  about it. HubSpot's answers 302 to a good key, a wrong key and no key alike
 *  (measured 2026-10-08), so the HEAD-root probe stamped `ok` on ANY Service
 *  Key — a mistyped one passed Save — and credential rotation refused every
 *  replacement, because its invalid control key passed too
 *  (`credential_check_did_not_require_auth`). A vendor like that names an
 *  authenticated read here, and the probe GETs it instead of the root.
 *  HubSpot's `/account-info/v3/details` answered 200 to the working key and
 *  401 to a wrong one and to none; HubSpot lists only the `oauth` scope for
 *  it, which every HubSpot OAuth app is granted. */
const VENDOR_PROBE_PATHS: Readonly<Record<string, string>> = {
  hubspot: '/account-info/v3/details',
};

const vendorProbePath = (vendor: string | undefined): string | undefined =>
  vendor !== undefined && Object.hasOwn(VENDOR_PROBE_PATHS, vendor)
    ? VENDOR_PROBE_PATHS[vendor]
    : undefined;

/** Where a vendor's pasted `bearer` key reports its own scopes. An app
 *  connection records its scopes at sign-in; a pasted key has no sign-in, so
 *  without this its pack coverage stays "unknown" and a missing scope shows
 *  only when a run is refused. HubSpot answers this POST with `scopes` only
 *  when the key is the Bearer AND is named in the body as `tokenKey`
 *  (measured 2026-10-09). Without the header it answers 404, which is how the
 *  endpoint was first written off as absent; with a `{}` body it answers 400. */
const VENDOR_BEARER_SCOPE_PATHS: Readonly<Record<string, string>> = {
  hubspot: '/oauth/v2/private-apps/get/access-token-info',
};

const vendorBearerScopePath = (vendor: string | undefined): string | undefined =>
  vendor !== undefined && Object.hasOwn(VENDOR_BEARER_SCOPE_PATHS, vendor)
    ? VENDOR_BEARER_SCOPE_PATHS[vendor]
    : undefined;

/** D-192 slice 4 — the messenger vendor of a notification connection
 *  (slack / telegram), declaration-driven per the kinds-taxonomy §0 rule (a
 *  subtype that carries a `MessengerVendorDeclaration`). `undefined` for a
 *  non-messenger notification (email / in-app) or any non-notification
 *  connection — those own no `contact_platform_link` footprint to retract. */
const resolveMessengerVendor = (
  kind: ConnectionKind,
  existing: { subtype?: string | null } | null,
): string | undefined => {
  if (kind !== 'notification' || existing == null || !existing.subtype) return undefined;
  return getMessengerVendorDeclaration(existing.subtype) !== null ? existing.subtype : undefined;
};

export const handleConnectionDelete = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind; remove_mirror_data?: boolean },
): Promise<{
  deleted: boolean;
  purged?: ConnectionDataPurgeSummary;
  webhook_doors?: import('@recued/contracts').DishWebhookDoorChange[];
}> => {
  const a = ensureRecordArgs('collection.connection.delete', args);
  const name = ensureName('collection.connection.delete', a.name);
  const kind = ensureKind('collection.connection.delete', a.kind);
  // D-192 source-data-removal — the opt-in "also remove the [N] records"
  // checkbox (default off, ratified). Coerced strictly so any non-true value
  // preserves the mirror data.
  const removeMirrorData = a.remove_mirror_data === true;
  // D-136 P6 — capture the vendor (api connections only) BEFORE
  // dropping the row so the cascade can tombstone vendor-entity
  // enrichments. Vendor lives in `config_json.vendor` for HubSpot /
  // Salesforce / future vendors (boot wires read the same shape);
  // `subtype` is the fallback for older / non-vendor api flavors.
  // Non-api kinds skip vendor cleanup entirely.
  const existing = deps.store.get(kind, name);
  if (kind === 'api' && deps.store.permissionCleanupId?.(name)) throw new RpcError('conflict', 'Finish the saved permission cleanup before deleting this API connection.');
  if (kind === 'api') deps.assertCollectionUnreferenced?.(name);
  const vendor =
    kind === 'api' ? resolveVendorFromConnection(existing) : undefined;
  // D-192 slice 4 — a messenger notification connection (slack/telegram) retracts
  // its D-138 `contact_platform_link` associations on teardown. Resolved from the
  // subtype's `MessengerVendorDeclaration`; undefined for api / non-messenger.
  const messengerVendor = resolveMessengerVendor(kind, existing);
  // D-192 source-data-removal — when the user opted in, hard-delete the
  // connection's mirrored footprint. This MUST run BEFORE `store.delete`:
  // `store.delete` synchronously fires the source-boot delete hooks, which
  // `unregisterSource` every registry Source of this connection — after which
  // `purgeConnectionData`'s `listSources()` walk is blind to them and purges
  // nothing. Two disjoint footprints, gated by kind (the `(kind, name)` PK lets
  // a non-api row share a name with an api row, so each kind must reach ONLY its
  // own data):
  //   - `api` → registry Sources (work-entity/file mirror + their cascade) + the
  //     D-190 CRM platform-reference mirror (slice 3a/3b);
  //   - `notification` + messenger subtype → the D-138 contact-link associations
  //     this connection contributed (slice 4).
  // `existing !== null` gates on the row being present (get→delete is a
  // synchronous span, so a present row is guaranteed deletable below).
  // Best-effort: a purge throw never fails the delete rpc (idempotent — a re-run
  // completes it).
  const purgeable = kind === 'api' || messengerVendor !== undefined;
  let purged: ConnectionDataPurgeSummary | undefined;
  let purgeFailure: unknown;
  if (existing !== null && removeMirrorData && purgeable && deps.purgeConnectionData) {
    try {
      purged = deps.purgeConnectionData({
        connection_name: name,
        ...(vendor ? { vendor } : {}),
        ...(messengerVendor ? { messenger_vendor: messengerVendor } : {}),
      });
    } catch (err) {
      purgeFailure = err;
      purged = undefined;
    }
  }
  // ⛔⛔⛔ THIS ONE IS NOT BEST-EFFORT, AND ITS TWO NEIGHBOURS BELOW STILL ARE.
  // The difference is structural, not a matter of taste: `teardownGeneratedPack`
  // and `cascadeForConnectionDelete` run AFTER `store.delete` and each has a real
  // recovery path (retry the delete; the next housekeeping cascade). The purge runs
  // BEFORE it, and `store.delete` DESTROYS its recovery path — once the row is gone
  // `listSources()` cannot reach this connection's sources, which is exactly why the
  // purge has to run first.
  //
  // This block used to swallow the throw with the comment "the purge is idempotent +
  // re-runnable". IT IS NOT RE-RUNNABLE. A re-run reads `deps.store.get(kind, name)`,
  // gets null, and the purge is gated on `existing !== null` — so it never runs again.
  // The residue was orphaned permanently and the owner was told the delete succeeded,
  // having explicitly asked for their mirrored data to be removed. For a product whose
  // promise is that the data is yours and you can remove it, a silent failure here is
  // the worst available outcome.
  //
  // ⇒ Keep the row instead. The connection staying visible IS the error report, it
  // keeps the residue reachable, and it makes the retry actually work.
  // ⚠ NOBODY IS TRAPPED: the purge is only attempted when the caller opted in with
  // `remove_mirror_data`, so a connection whose purge cannot succeed is still
  // deletable by asking for the delete without the removal.
  if (purgeFailure !== undefined) {
    throw new RpcError(
      'conflict',
      'collection.connection.delete: the mirrored data for this connection could not be '
      + 'removed, so the connection was KEPT — deleting it would leave that data on disk '
      + 'with nothing able to find it again. Retry, or delete without "also remove the '
      + 'mirrored records" if you want the connection gone and the data left in place. '
      + `Cause: ${purgeFailure instanceof Error ? purgeFailure.message : String(purgeFailure)}`,
      409,
      'collection.connection.delete',
      { connection_preserved: true, mirror_data_preserved: true },
    );
  }
  if (kind === 'api') deps.assertCollectionUnreferenced?.(name);
  const deleted = deps.store.delete(kind, name);
  // D-225 Slice 2 — a generated MCP pack is an artifact OF this connection: its
  // every operation dispatches through a connection that no longer exists, so
  // leaving it installed leaves a pack that is dead in every op. Runs AFTER the
  // row is deleted, which is also what makes the reverse cascade terminate.
  if (deleted && kind === 'mcp' && deps.teardownGeneratedPack) {
    try {
      await deps.teardownGeneratedPack(await mcpGeneratedPackSlug({ kind, name }));
    } catch {
      // Best-effort — the connection is already gone and a throw here would
      // leave the owner unable to retry the delete.
    }
  }
  if (deleted && deps.cascadeForConnectionDelete) {
    try {
      deps.cascadeForConnectionDelete(kind, name, vendor);
    } catch {
      // Best-effort — cascade exceptions don't fail the rpc. The next
      // housekeeping cascade fire (or a manual topic-reset) cleans up
      // any orphaned enrichment rows.
    }
  }
  // Record the `source_data_purged` provenance row once the teardown
  // completed (spec § 3 "Never" tier keeps audit / memory even as the live
  // data is removed). Best-effort — an audit failure never fails the rpc.
  if (deleted && purged && deps.auditLog) {
    try {
      await deps.auditLog.logActivity({
        activity_id: '',
        timestamp: deps.now?.() ?? Date.now(),
        action: 'source_data_purged',
        target: name,
        detail: JSON.stringify({
          kind,
          ...(vendor ? { vendor } : {}),
          ...(messengerVendor ? { messenger_vendor: messengerVendor } : {}),
          ...purged,
        }),
      });
    } catch {
      // Swallow — the purge already happened; the ledger row is best-effort.
    }
  }
  // R2 build step 4c.4 — deleting an `api` connection removes a provider, which
  // can flip recipes blocked; recompute + broadcast the new snapshot (best-effort,
  // only when a row was actually removed).
  if (deleted && kind === 'api') deps.recipeRunnabilityBroadcast?.recomputeAndEmit();
  // D-320 phase 3 (3b) — the webhook doors follow where those packs' runs go now
  // (what the Delete dialog said): only the ones that moved are news.
  const moved = deleted && kind === 'api'
    ? (deps.webhookDoorsMoved?.() ?? []).filter((change) => change.state !== 'unchanged')
    : [];
  return {
    deleted,
    ...(deleted && purged ? { purged } : {}),
    ...(moved.length > 0 ? { webhook_doors: [...moved] } : {}),
  };
};

/** D-192 source-data-removal slice 3c/4 — the read-only "[N] records" preview the
 *  removal-confirm dialog fetches on open to label its "also remove the mirrored
 *  data" checkbox. Counts exactly what a `remove_mirror_data: true` delete would
 *  purge, never mutating, matching the delete's kind-gated footprints:
 *    - `api` → per-Source mirror / work-entity + the D-190 CRM footprint (3c);
 *    - `notification` + messenger subtype → this connection's D-138 contact-link
 *      associations (slice 4).
 *  A non-purgeable (non-api, non-messenger) / missing / unwired (dbless)
 *  connection has nothing to remove → `count: 0` (the delete is likewise tolerant
 *  of a missing row, so the dialog degrades cleanly). */
export const handleConnectionPreviewPurge = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<{ count: number }> => {
  const a = ensureRecordArgs('collection.connection.previewPurge', args);
  const name = ensureName('collection.connection.previewPurge', a.name);
  const kind = ensureKind('collection.connection.previewPurge', a.kind);
  if (!deps.previewConnectionPurgeCount) return { count: 0 };
  if (kind !== 'api' && kind !== 'notification') return { count: 0 };
  const existing = deps.store.get(kind, name);
  if (existing === null) return { count: 0 };
  const vendor = kind === 'api' ? resolveVendorFromConnection(existing) : undefined;
  const messengerVendor = resolveMessengerVendor(kind, existing);
  // A notification connection that isn't a messenger vendor (email / in-app)
  // owns no purgeable footprint — mirror the delete's `purgeable` gate.
  if (kind === 'notification' && messengerVendor === undefined) return { count: 0 };
  return {
    count: deps.previewConnectionPurgeCount({
      connection_name: name,
      ...(vendor ? { vendor } : {}),
      ...(messengerVendor ? { messenger_vendor: messengerVendor } : {}),
    }),
  };
};

const probeConnection = async (
  deps: ConnectionRpcDeps,
  args: {
    name: string;
    kind: ConnectionKind;
    expected_updated_at?: number;
  },
  /** `signal`: the server is stopping (the idle drift probe's cycle). It
   *  aborts the probe's own requests and channels, never a token exchange,
   *  and a stopped probe leaves the row's health as it was — what it saw was
   *  cut short. A credential it renewed is still written. */
  opts: { signal?: AbortSignal } = {},
): Promise<{
  health: ConnectionHealth;
  connection_updated_at: number;
  credential_correction?: ConnectionCredentialRejectionCorrection;
  descriptors?: McpToolDescriptor[];
}> => {
  const a = ensureRecordArgs('collection.connection.probe', args);
  const name = ensureName('collection.connection.probe', a.name);
  const kind = ensureKind('collection.connection.probe', a.kind);
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `collection.connection.probe: no ${kind} connection named '${name}'`,
    );
  }
  const expectedUpdatedAt = ensureExpectedConnectionUpdatedAt(
    'collection.connection.probe',
    a.expected_updated_at,
  );
  assertConnectionEditorIsCurrent(
    'collection.connection.probe',
    expectedUpdatedAt,
    existing,
  );
  const latestAttemptAtProbeStart =
    deps.store.getLatestCredentialRotationAttempt?.(kind, name) ?? null;
  const postSafeStopLineage = latestAttemptAtProbeStart?.status === 'failed'
    && latestAttemptAtProbeStart.safe_stop_acknowledged_at !== undefined
    && credentialSafeStopFromAttempt(latestAttemptAtProbeStart, true) !== null
    ? {
        attemptId: latestAttemptAtProbeStart.attempt_id,
        acknowledgedAt:
          latestAttemptAtProbeStart.safe_stop_acknowledged_at,
        lineageHash: credentialSafeStopAcknowledgementToken(
          latestAttemptAtProbeStart,
        ),
      }
    : null;
  let probeSnapshot = connectionRowFingerprint(existing);
  const now = deps.now?.() ?? Date.now();
  // A probe is a durable row write. Keep the row revision strictly monotonic
  // without changing the provider-check timestamp used by token expiry and
  // the verification receipt.
  let connectionUpdatedAt = Math.max(now, existing.updated_at + 1);
  const maxErrorLen = 256;
  const probeTimeoutMs = 10_000;
  // Production composition does not inject a fetcher. Keep the probe's
  // deadline active through response-body consumption, cap every body, and
  // refuse cross-origin redirects before credentials can follow them. The
  // narrow injected seam remains for deterministic tests.
  const stop = opts.signal;
  const mcpHttpFetch = kind === 'mcp' ? mcpConnectionFetch(existing, deps.resolveFetch) : undefined;
  const fetcher: HttpFetcher = deps.fetcher ?? (() => {
    const bounded = makeBoundedOriginHttpFetcher({
      timeoutMs: probeTimeoutMs,
      ...(mcpHttpFetch ? { fetchImpl: mcpHttpFetch } : {}),
    });
    return stop === undefined ? bounded : (url, init) => bounded(url, { ...init, signal: stop });
  })();
  const truncateError = (message: string): string =>
    message.length > maxErrorLen ? message.slice(0, maxErrorLen) : message;
  // D-225 Slice 2 — the full descriptors behind `health.tool_hashes`, surfaced
  // so the pack-preview handler reuses THIS probe rather than running a second
  // one. `health` is unchanged; a caller that ignores this sees no difference.
  let capturedDescriptors: McpToolDescriptor[] | undefined;
  type PersistedProbeHealth = ConnectionHealth & {
    access_check_key?: string;
    access_authority?: string;
    access_checks?: ConnectionAccessCheck[];
    access_checks_complete?: boolean;
    /** Server-private causal marker. It is stripped from the probe response;
     * list recovery uses it to bind one acknowledged attempt to the exact row
     * revision checked, even across clock rollback or timestamp collision. */
    post_safe_stop_verification?: {
      acknowledged_at: number;
      lineage_hash: string;
      connection_updated_at: number;
    };
  };
  const healthOf = (
    status: ConnectionHealth['status'],
    last_error?: string,
    tools?: string[],
    tool_hashes?: string[],
    mcp_tool_schemas?: Record<string, unknown>,
    /** ⚠ NAMED, not a sixth positional. Five was already the limit at which a
     *  call site stops being readable, and this one is optional on every path
     *  but the modern MCP success. */
    extra?: { push?: McpPushCapability },
  ): PersistedProbeHealth => ({
    status,
    last_probed_at: now,
    ...(extra?.push !== undefined ? { push: extra.push } : {}),
    ...(postSafeStopLineage !== null
      ? {
          post_safe_stop_verification: {
            acknowledged_at: postSafeStopLineage.acknowledgedAt,
            lineage_hash: postSafeStopLineage.lineageHash,
            connection_updated_at: connectionUpdatedAt,
          },
        }
      : {}),
    ...(last_error ? { last_error: truncateError(last_error) } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(tool_hashes !== undefined ? { tool_hashes } : {}),
    ...(mcp_tool_schemas !== undefined ? { mcp_tool_schemas } : {}),
  });
  const errorMessage = (err: unknown): string =>
    err instanceof Error ? err.message : String(err);
  /** Keep a rejected credential distinct from a provider/network failure. The
   * exchange helpers carry only non-secret status/cause metadata; malformed
   * successful responses remain `unknown` because neither the credential nor
   * reachability is the proven cause. */
  const credentialExchangeFailureHealth = (
    err: unknown,
    reason: string,
  ): ConnectionHealth => {
    const details = isRecord(err) && isRecord(err.details) ? err.details : {};
    const status = details.status;
    if (typeof status === 'number') {
      if (status === 408 || status === 429 || status >= 500) {
        return healthOf('unreachable', reason);
      }
      if (status >= 400 && status < 500) {
        return healthOf('auth_failed', reason);
      }
    }
    if (details.cause === 'network') {
      return healthOf('unreachable', reason);
    }
    return healthOf('unknown', reason);
  };
  const fetchTimed = async (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
    timeoutMs = probeTimeoutMs,
  ): Promise<Awaited<ReturnType<HttpFetcher>>> => {
    // The bounded production fetcher owns one abortable deadline spanning
    // connect, headers, redirects, and body. A second Promise.race would return
    // just before its abort timer and briefly orphan the underlying request.
    if (deps.fetcher === undefined) return fetcher(url, init);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fetcher(url, init),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('probe_timeout')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  // A provider may move a tenant between provider-owned origins and return the
  // replacement beside a rotated OAuth credential. Keep the candidate config
  // local until the probe has completed and the optimistic row check below has
  // passed, just like `authCiphertext`: the in-flight probe must use the new
  // origin, but a concurrent editor must still win without a partial write.
  let configJson = existing.config_json;
  const readConfig = (): Record<string, unknown> => {
    const parsed: unknown = JSON.parse(configJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error('malformed_config');
  };
  const authString = (auth: ConnectionAuth, field: string): string => {
    const value = (auth as unknown as Record<string, unknown>)[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`auth.${field}_missing`);
    }
    return value;
  };
  const authName = (auth: ConnectionAuth, field: string): string => {
    const value = authString(auth, field);
    if (PROTOTYPE_SENSITIVE_KEYS.has(value)) {
      throw new Error(`auth.${field}_reserved`);
    }
    return value;
  };
  const applyAuth = (
    auth: ConnectionAuth,
    headers: Record<string, string>,
    url: URL,
  ): void => {
    switch (auth.type) {
      case 'managed_oauth':
        return; // D-322 — applied by the managed fetch port below.
      case 'none':
        return;
      case 'bearer':
        headers.Authorization = `Bearer ${authString(auth, 'token')}`;
        return;
      case 'basic':
        headers.Authorization = `Basic ${btoa(`${authString(auth, 'username')}:${authString(auth, 'password')}`)}`;
        return;
      case 'header': {
        const res = validateHeaderAuthEntries((auth as Record<string, unknown>).headers);
        if (!res.ok) throw new Error(`auth.headers_${res.issue.code}`);
        // Validated header names are proto-safe — the plain-object writes are sound.
        for (const h of res.entries) headers[h.header_name] = h.value;
        return;
      }
      case 'query':
        url.searchParams.set(authName(auth, 'param_name'), authString(auth, 'value'));
        return;
      case 'oauth2_refresh':
      case 'oauth2_client_credentials':
      // D-218 — the exchanged `accessJwt` is an ordinary bearer on the wire.
      // ⚠ A row that has never exchanged has none, so the probe reports
      // `auth_failed` rather than succeeding against an unauthenticated
      // endpoint — which is the honest answer until slice 1 can mint one.
      case 'atproto_session':
        headers.Authorization = `Bearer ${authString(auth, 'current_access_token')}`;
        return;
      // ⛔ Signed for GET, because that is the only method whose result this
      // probe reads. The API probe tries HEAD first and falls back to GET, and
      // it signs ONCE before either — which is correct for every scheme in the
      // registry today, since `binance_hmac_sha256` signs the query string and
      // the body, not the method. ⚠ A future scheme that signs the METHOD
      // (Robinhood's does) cannot be added without moving this call inside the
      // per-attempt path; that is a real constraint on the registry, recorded
      // here rather than discovered later.
      case 'request_signature':
        Object.assign(headers, applyRequestSignature(
          auth,
          { method: 'GET', url },
          deps.now?.() ?? Date.now(),
        ));
        return;
      // ⚠ Unreachable — `probeApi` returns `unknown` before calling this for a
      // `body_field` record, because a GET/HEAD probe has no body to put the
      // credential in. Enumerated anyway so the `never` guard below keeps its
      // meaning: falling through to it would be the silent-anonymous-probe bug
      // it exists to catch, and a caller that ever reaches applyAuth with one
      // of these should get nothing rather than a partial application.
      case 'body_field':
        return;
      // D-418: handed to the program when it starts (`probeMcp`'s stdio branch),
      // so no request this function builds carries it.
      case 'env':
        return;
      // ⛔ Same `never` guard, same reason, as the redaction switch below: this
      // one has no default either, and a member that falls through here applies
      // NO credential — so the probe would call the endpoint unauthenticated
      // and report whatever an anonymous request earns. For a public endpoint
      // that is a green health check on a credential nobody verified.
      default: {
        const unreachable: never = auth;
        void unreachable;
        return;
      }
    }
  };
  /** Strip every credential this connection holds out of a probe error before
   *  it is persisted to `health_json` and rendered in Settings.
   *
   *  ⚠ **Hoisted out of `probeMcp` by D-218.** It lived inside the MCP probe,
   *  so `probeApi` could not reach it and returned raw transport errors — a
   *  bearer token or a basic password quoted by a failing target went straight
   *  into durable storage. `auth` is a parameter now rather than a closure
   *  capture, which is what let it move. */
  const redactProbeSecrets = (
    auth: ConnectionAuth,
    message: string,
    extraSecrets: readonly string[] = [],
  ): string => hideValues(message, [...extraSecrets, ...connectionAuthSecrets(auth)]);

  const classifyHttpReachability = async (
    response: Awaited<ReturnType<HttpFetcher>> | Response,
  ): Promise<ConnectionHealth> => {
    // API probe table: 2xx/3xx => ok; 401/403 => auth_failed, unless the
    // 403 reports a reached limit; any other HTTP response proves
    // reachability, but not usable access.
    const { status } = response;
    if (await refusesSignIn(response, now)) {
      return healthOf('auth_failed', `http_status_${status}`);
    }
    if (status >= 200 && status < 400) return healthOf('ok');
    return healthOf('unknown', `http_status_${status}`);
  };
  const jsonRpc = async (
    endpoint: string,
    headers: Record<string, string>,
    body: Record<string, unknown>,
    timeoutMs = probeTimeoutMs,
  ): Promise<{ httpStatus: number; denied: boolean; envelope?: Record<string, unknown>; sessionId?: string }> => {
    const response = await fetchTimed(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }, timeoutMs);
    const shaped = response as typeof response & {
      headers?: Headers;
      text?: () => Promise<string>;
    };
    // The session a handshake-era server mints at `initialize`; every later request
    // must echo it, or a stateful server answers 400 "No valid session ID provided".
    const minted = typeof shaped.headers?.get === 'function'
      ? shaped.headers.get('mcp-session-id') ?? undefined
      : undefined;
    const session = minted !== undefined ? { sessionId: minted } : {};
    // By the headers alone, as the MCP adapter does: the body is read below.
    const denied = response.status === 401 || (response.status === 403
      && vendorLimit(403, shaped.headers ?? new Headers(), undefined, now) === undefined);
    try {
      if (typeof body.id !== 'number') return { httpStatus: response.status, denied, ...session };
      const parsed = shaped.headers?.get !== undefined && typeof shaped.text === 'function'
        ? (await readMcpHttpEnvelope(response as unknown as Response, body.id)).envelope
        : await response.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
          httpStatus: response.status,
          denied,
          envelope: parsed as unknown as Record<string, unknown>,
          ...session,
        };
      }
    } catch {
      // An unrecognized/empty 4xx response is the legacy-era fallback signal.
    }
    return { httpStatus: response.status, denied, ...session };
  };
  /** What an MCP server's refusal says of the connection: the sign-in was
   *  refused, or a limit is reached (429, or a 403 that says so). */
  const refusedHealth = (
    { httpStatus, denied }: { httpStatus: number; denied: boolean },
  ): ConnectionHealth | undefined => {
    if (denied) return healthOf('auth_failed', `http_status_${httpStatus}`);
    return httpStatus === 429 || httpStatus === 403
      ? healthOf('unreachable', `http_status_${httpStatus}`)
      : undefined;
  };
  const probeApi = async (
    auth: ConnectionAuth,
    authenticatedPath?: string,
  ): Promise<ConnectionHealth> => {
    const config = readConfig();
    const base = config.base_url;
    if (typeof base !== 'string' || base.trim() === '') {
      return healthOf('unknown', 'missing_base_url');
    }
    // ⛔ A GET/HEAD probe cannot carry a body credential, so it cannot verify
    // one — and the failure mode of pretending otherwise is the bad one. The
    // probe would call the endpoint with no credential at all and report
    // whatever an anonymous request earns; on a vendor whose base URL answers
    // 200 to anyone, that is a GREEN health check on a credential nobody
    // checked. `unknown` is the truthful answer: this connection's credential
    // is verified by the first operation that uses it, not here.
    if (auth.type === 'body_field') {
      return healthOf('unknown', 'body_field_auth_not_probeable');
    }
    const probePath = authenticatedPath
      ?? vendorProbePath(resolveVendorFromConnection(existing));
    const url = probePath === undefined
      ? new URL(base)
      : composeApiUrl(base, probePath);
    const unsignedUrl = url.toString();
    apiAccessCheckKey = connectionApiAccessKey(probePath === undefined ? 'HEAD' : 'GET', unsignedUrl);
    const headers: Record<string, string> = {};
    applyAuth(auth, headers, url);
    try {
      if (auth.type === 'managed_oauth') {
        const response = await requireManagedOAuth(deps).fetch(auth, url.toString(), {
          method: probePath === undefined ? 'HEAD' : 'GET', signal: AbortSignal.timeout(probeTimeoutMs),
        });
        const classified = await classifyHttpReachability(response);
        await response.body?.cancel();
        if (response.status >= 200 && response.status < 300 && probePath !== undefined) classified.access_verified_at = classified.last_probed_at;
        // A public API root cannot prove the credential or required permissions work.
        return classified.status === 'ok' && probePath === undefined
          ? healthOf('unknown', 'managed_oauth_permissions_unverified') : classified;
      }
      // A vendor-specific path names an authenticated query, so call it as
      // GET directly. The generic endpoint probe retains its cheap HEAD → GET
      // fallback for APIs without a declared health resource.
      if (probePath !== undefined) {
        const get = await fetchTimed(url.toString(), { method: 'GET', headers });
        const classified = await classifyHttpReachability(get);
        if (get.status >= 200 && get.status < 300) classified.access_verified_at = classified.last_probed_at;
        return classified;
      }
      const head = await fetchTimed(url.toString(), { method: 'HEAD', headers });
      if (head.status === 405 || head.status === 501) {
        apiAccessCheckKey = connectionApiAccessKey('GET', unsignedUrl);
        const get = await fetchTimed(url.toString(), { method: 'GET', headers });
        return await classifyHttpReachability(get);
      }
      return await classifyHttpReachability(head);
    } catch (err) {
      // ⛔ **D-218 — this catch did NOT redact, and had not since it was
      // written.** `last_error` is PERSISTED to `health_json` and rendered in
      // Settings, and a transport error frequently quotes the request it
      // failed on. Every other probe path (mcp / stream / notification) routes
      // its raw message through `redactProbeSecrets`; the api path returned it
      // verbatim, so a `bearer` token, a `basic` password or a `query` value
      // could land in durable storage and on screen.
      //
      // ⚠ **Pre-existing, and found only because a NEW auth type made it
      // matter more** — this one stores an APP PASSWORD, a reusable account
      // credential that outlives every token derived from it. The
      // status-classified paths above are unaffected: they emit
      // `http_status_<n>`, which carries nothing.
      return healthOf('unreachable', redactProbeSecrets(auth, errorMessage(err)));
    }
  };
  /** The scopes a `bearer` key reports for itself (`VENDOR_BEARER_SCOPE_PATHS`).
   *  `undefined` unless the vendor answers with a clean list, so coverage then
   *  reads "unknown", a soft hint, never a false "missing". Only the scope
   *  names are kept; no error from this call is stored or shown. */
  const readBearerScopes = async (
    auth: ConnectionAuth & { type: 'bearer' },
    scopePath: string,
  ): Promise<string[] | undefined> => {
    const base = readConfig().base_url;
    if (typeof base !== 'string' || base.trim() === '') return undefined;
    const url = composeApiUrl(base, scopePath);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    applyAuth(auth, headers, url);
    try {
      const response = await fetchTimed(url.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({ tokenKey: auth.token }),
      });
      if (response.status !== 200) return undefined;
      const body = await response.json();
      return isRecord(body)
        ? ensureGrantedScopes('collection.connection.probe', body.scopes)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const probeMcp = async (auth: ConnectionAuth): Promise<ConnectionHealth> => {
    const config = readConfig();
    // Match live execution's source of truth (`getTransport`): the row subtype
    // wins, with config.transport only as a legacy-row fallback. Probing a
    // different transport than recipes use can produce a false green.
    const transport = typeof existing.subtype === 'string'
      && MCP_SUBTYPES.has(existing.subtype)
      ? existing.subtype
      : config.transport;
    const deadline = Date.now() + (transport === 'stdio' ? deps.programStartMs ?? probeTimeoutMs : probeTimeoutMs);
    const remainingProbeMs = (): number => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('probe_timeout');
      return remaining;
    };
    const streamHealth = async (
      result: Awaited<ReturnType<typeof probeMcpStreamTools>>,
    ): Promise<ConnectionHealth> => {
      const streamHashes = result.ok ? await mcpMintedHashes(result.descriptors) : undefined;
      if (result.ok) capturedDescriptors = result.descriptors;
      if (result.ok) return healthOf('ok', undefined, result.tools, streamHashes);
      const suffix = result.stage === 'tools_list' ? 'tools_list' : 'initialize';
      return result.reason === 'jsonrpc_error'
        ? healthOf('auth_failed', `jsonrpc_${suffix}_error`)
        : healthOf('unreachable', `jsonrpc_${suffix}_${result.reason}`);
    };
    const streamFailure = (
      err: unknown,
      extraSecrets: readonly string[] = [],
    ): ConnectionHealth => {
      const rawMessage = errorMessage(err);
      const authStatus = /\bHTTP (401|403)\b/i.exec(rawMessage)?.[1];
      return authStatus
        ? healthOf('auth_failed', `http_status_${authStatus}`)
        : healthOf('unreachable', redactProbeSecrets(auth, rawMessage, extraSecrets));
    };

    if (transport === 'stdio') {
      const spawnStdioMcp = deps.spawnStdioMcp;
      if (spawnStdioMcp === undefined) {
        return healthOf('unknown', 'transport_stdio_probe_unavailable');
      }
      const launch = resolveStdioMcpLaunchSpec(config);
      if (!launch.ok) return healthOf('unknown', `stdio_${launch.code}`);
      const spec = withStdioLaunchSecrets(launch.spec, auth);
      try {
        return streamHealth(await probeMcpStreamTools(
          (signal) => spawnStdioMcp(spec, { signal }),
          remainingProbeMs(),
          stop,
        ));
      } catch (err) {
        return streamFailure(err, spec.secrets);
      }
    }

    if (transport !== 'sse' && transport !== 'websocket') {
      return healthOf(
        'unknown',
        transport === undefined
          ? 'missing_transport'
          : `transport_${transport}_probe_unsupported`,
      );
    }
    const endpoint = config.endpoint;
    if (typeof endpoint !== 'string' || endpoint.trim() === '') {
      return healthOf('unknown', 'missing_endpoint');
    }
    const url = new URL(endpoint);
    const headers: Record<string, string> = {};
    applyAuth(auth, headers, url);

    if (transport === 'websocket') {
      if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        return healthOf('unknown', 'websocket_endpoint_must_use_ws');
      }
      const wsConnect = deps.wsConnect;
      if (wsConnect === undefined) {
        return healthOf('unknown', 'transport_websocket_probe_unavailable');
      }
      try {
        return streamHealth(await probeMcpStreamTools(
          (signal) => wsConnect(url.toString(), { headers, signal }),
          remainingProbeMs(),
          stop,
        ));
      } catch (err) {
        return streamFailure(err);
      }
    }

    headers['Content-Type'] = 'application/json';
    // Streamable HTTP (2025-03-26 on) requires a client to accept both; an SDK
    // server answers `initialize` with 406 otherwise. This sent `application/json`
    // alone until 2026-10-25, so the check reached no such server and fell back to
    // the 2024 transport, reporting "unreachable" while dispatch worked.
    headers.Accept = 'application/json, text/event-stream';
    try {
      const discoverHeaders = {
        ...headers,
        ...modernMcpHttpHeaders('server/discover', {}),
      };
      const discover = await jsonRpc(url.toString(), discoverHeaders, {
        jsonrpc: '2.0',
        id: 1,
        method: 'server/discover',
        params: {
          _meta: modernMcpRequestMeta({ name: 'recued-connection-probe', version: '1' }),
        },
      }, remainingProbeMs());
      const discoverRefused = refusedHealth(discover);
      if (discoverRefused !== undefined) return discoverRefused;
      if (discover.httpStatus >= 500) {
        return healthOf('unreachable', `http_status_${discover.httpStatus}`);
      }

      const clientInfo = { name: 'recued-connection-probe', version: '1' };
      const modern = discover.envelope?.error === undefined
        && selectMcpDiscoverVersion(discover.envelope?.result) === MCP_MODERN_PROTOCOL_VERSION;
      if (!modern && isModernMcpProtocolError(discover.envelope)) {
        const code = (discover.envelope?.error as { code?: unknown } | undefined)?.code;
        return healthOf('unreachable', `jsonrpc_discover_modern_error_${String(code)}`);
      }
      let requestHeaders = headers;
      if (modern) {
        requestHeaders = discoverHeaders;
      } else {
        // Handshake era, one POST endpoint (`2025-03-26` … `2025-11-25`).
        // Attempt it before the 2024-11-05 two-endpoint transport, whose
        // opening GET such a server answers with 405. This must run in
        // PRODUCTION, not only behind the injected-fetcher fixture seam —
        // gating it on `deps.fetcher` left the whole era reachable in tests
        // and unreachable for real users.
        const initialize = await jsonRpc(url.toString(), headers, {
          jsonrpc: '2.0',
          id: 2,
          method: 'initialize',
          params: {
            protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo,
          },
        }, remainingProbeMs());
        const initializeRefused = refusedHealth(initialize);
        if (initializeRefused !== undefined) return initializeRefused;
        const selectedLegacy = initialize.envelope?.error === undefined
          ? selectMcpLegacyInitializeVersion(initialize.envelope?.result)
          : undefined;
        if (selectedLegacy !== undefined) {
          // Every request after the handshake echoes the session the server minted,
          // and from 2025-06-18 names the revision it settled on.
          requestHeaders = {
            ...headers,
            ...(initialize.sessionId !== undefined
              ? { 'Mcp-Session-Id': initialize.sessionId }
              : {}),
            ...handshakeMcpHttpHeaders(selectedLegacy),
          };
          await fetchTimed(url.toString(), {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify({
              jsonrpc: '2.0',
              method: 'notifications/initialized',
              params: {},
            }),
          }, remainingProbeMs());
        } else if (deps.fetcher !== undefined) {
          // The narrow injected fetcher cannot model the two-endpoint SSE
          // transport (it has no streaming GET), so under that fixture seam a
          // failed handshake is terminal and keeps its specific diagnostic —
          // rather than silently escaping to the network-backed fetch below.
          if (!initialize.envelope) {
            return healthOf('unreachable', `http_status_${initialize.httpStatus}`);
          }
          if (initialize.envelope.error !== undefined) {
            return healthOf('auth_failed', 'jsonrpc_initialize_error');
          }
          return healthOf('unreachable', 'jsonrpc_initialize_unsupported_version');
        } else {
          const legacyFetch = mcpHttpFetch ?? globalThis.fetch.bind(globalThis);
          return await streamHealth(await probeMcpLegacySseTools(
            stop === undefined ? legacyFetch : (input, init) => legacyFetch(input, {
              ...init,
              signal: init?.signal ? AbortSignal.any([init.signal, stop]) : stop,
            }),
            url.toString(),
            headers,
            remainingProbeMs(),
          ));
        }
      }
      const tools = new Set<string>();
      // D-225 Slice 2 — deduped on NAME like the name set, so a tool repeated
      // across pages cannot produce two hashes that later read as drift.
      const descriptors = new Map<string, McpToolDescriptor>();
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < MCP_TOOL_LIST_PROBE_MAX_PAGES; pageIndex += 1) {
        const listParams = cursor === undefined ? {} : { cursor };
        const toolsListHeaders = modern
          ? { ...requestHeaders, ...modernMcpHttpHeaders('tools/list', listParams) }
          : requestHeaders;
        const toolsList = await jsonRpc(url.toString(), toolsListHeaders, {
          jsonrpc: '2.0',
          id: 3 + pageIndex,
          method: 'tools/list',
          params: modern
            ? withModernMcpRequestMeta(listParams, clientInfo)
            : listParams,
        }, remainingProbeMs());
        const toolsListRefused = refusedHealth(toolsList);
        if (toolsListRefused !== undefined) return toolsListRefused;
        if (!toolsList.envelope) {
          return healthOf('unreachable', `http_status_${toolsList.httpStatus}`);
        }
        if (toolsList.envelope.error !== undefined) {
          return healthOf('auth_failed', 'jsonrpc_tools_list_error');
        }
        const page = parseMcpToolListPage(toolsList.envelope.result, {
          validateHttpHeaders: modern,
        });
        if (!page.ok) {
          return healthOf('unreachable', 'jsonrpc_tools_list_invalid_response');
        }
        for (const tool of page.tools) tools.add(tool);
        for (const d of page.descriptors) if (!descriptors.has(d.name)) descriptors.set(d.name, d);
        if (page.nextCursor === undefined) {
          capturedDescriptors = [...descriptors.values()];
          // Case 1 — the push surface, asked for on the same probe that just
          // asked for the tools. ⛔ WRAPPED SO IT CANNOT DEMOTE A HEALTHY
          // CONNECTION: `probeMcpPushSupport` returns a capability answer for
          // every branch including refusal, and a throw here would turn "this
          // ordinary server does not push" into `unreachable`.
          let push: McpPushCapability | undefined;
          if (modern) {
            try {
              // ⛔⛔ THE PROBE'S OWN FETCHER, NOT `globalThis.fetch`. An
              // earlier cut of this passed `deps.resolveFetch ?? globalThis
              // .fetch` and every test still passed — because the harness
              // injects `deps.fetcher`, so the push probe was firing at the
              // real network while the double sat untouched. In production
              // that bypasses auth injection, the bounded-origin fetcher and
              // the probe deadline. `fetchTimed` is what the rest of this
              // probe uses and is what carries all three.
              //
              // ⛔⛔ BUT NOT THE BOUNDED FETCHER FOR THE STREAM ITSELF IN PRODUCTION.
              // A listen stream stays open by design: the server acknowledges at
              // once and then holds the stream for notifications. The bounded
              // production fetcher reads a body to its END, so it waited out the
              // whole probe (10 s against the official SDK v2 server, which had
              // acknowledged in 1 ms) and recorded `listen_error` for a server
              // that does push. Production therefore streams, as the 2024 SSE
              // probe above does: pinned to the endpoint's origin, under the
              // probe's deadline, with the same auth-bearing headers; the push
              // probe's own reader stops at the acknowledgement. The injected
              // fixture seam keeps `fetchTimed`, so a test double is never
              // bypassed for the real network.
              const pushFetch = deps.fetcher === undefined
                ? (async (input, init) => fetchOriginPinned(
                    mcpHttpFetch ?? globalThis.fetch.bind(globalThis),
                    typeof input === 'string' ? input : String(input),
                    { ...init, signal: init?.signal ?? AbortSignal.timeout(remainingProbeMs()) },
                    url.origin,
                  )) as typeof fetch
                : (async (input, init) => {
                    const headers = init?.headers as Record<string, string> | undefined;
                    const response = await fetchTimed(
                      typeof input === 'string' ? input : String(input),
                      {
                        method: init?.method ?? 'POST',
                        ...(headers !== undefined ? { headers } : {}),
                        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
                      },
                      remainingProbeMs(),
                    );
                    return response as unknown as Response;
                  }) as typeof fetch;
              push = await probeMcpPushSupport(
                pushFetch,
                url.toString(),
                requestHeaders,
                remainingProbeMs(),
                clientInfo,
              );
            } catch {
              push = { resources: [], reason: 'listen_error' };
            }
          }
          return healthOf(
            'ok',
            undefined,
            [...tools],
            await mcpMintedHashes(capturedDescriptors),
            Object.fromEntries(capturedDescriptors.map((descriptor) => [
              descriptor.name,
              descriptor.input_schema ?? {},
            ])),
            ...(push !== undefined ? [{ push }] as const : []),
          );
        }
        if (seenCursors.has(page.nextCursor)) {
          return healthOf('unreachable', 'jsonrpc_tools_list_pagination_cycle');
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;
      }
      return healthOf('unreachable', 'jsonrpc_tools_list_pagination_limit');
    } catch (err) {
      return healthOf('unreachable', redactProbeSecrets(auth, errorMessage(err)));
    }
  };
  const probeJsonNotification = async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string },
    vendor: string,
    /** The credential this probe carries, if any. `last_error` is persisted to
     *  `health_json` and rendered in Settings, and the two error strings below
     *  are vendor- / fetcher-authored — so scrub the credential out of them
     *  BEFORE `healthOf` truncates (redacting after truncation could leave a
     *  token PREFIX behind). Load-bearing for the `url_token` placement, where
     *  the token is a URL path segment and any error that echoes the URL would
     *  otherwise persist it. */
    secret?: string,
  ): Promise<ConnectionHealth> => {
    const redact = (message: string): string => {
      if (!secret) return message;
      // Scrub the raw credential AND its percent-encoded renderings. Under the
      // `url_token` placement the token is a URL path segment, so an error that
      // echoes the NORMALIZED url carries it ENCODED, not raw — and which
      // encoding depends on the character: URL normalization escapes a space but
      // leaves `/` and `?` structural (that is `encodeURI`), while a fully
      // component-escaped rendering (`encodeURIComponent`) escapes those too.
      // Scrub every rendering rather than guess which one an error will carry.
      // (Today's real Slack / Telegram tokens hold no escapable character, so
      // this is hardening for a future vendor whose charset we do not control.)
      return [secret, encodeURI(secret), encodeURIComponent(secret)]
        .filter((rendering, i, all) => all.indexOf(rendering) === i)
        .reduce((message_, rendering) => message_.split(rendering).join('***'), message);
    };
    try {
      const response = await fetchTimed(url, init);
      if (response.status === 401 || response.status === 403) {
        return healthOf('auth_failed', `http_status_${response.status}`);
      }
      if (!response.ok) return healthOf('unreachable', `${vendor}_http_status_${response.status}`);
      const envelope = await response.json() as { ok?: unknown; error?: unknown; description?: unknown };
      if (envelope?.ok === false) {
        return healthOf(
          'auth_failed',
          redact(
            typeof envelope.error === 'string'
              ? envelope.error
              : (typeof envelope.description === 'string' ? envelope.description : `${vendor}_auth_failed`),
          ),
        );
      }
      return healthOf('ok');
    } catch (err) {
      return healthOf('unreachable', redact(errorMessage(err)));
    }
  };
  /** D-192 CORE #6 seam 8 — the generic chat-transport health probe. Every
   *  messenger vendor's probe is the same shape (call the vendor's cheap
   *  authenticated identity endpoint, classify the JSON envelope); the only
   *  per-vendor facts are the URL, the method, and where the credential rides —
   *  all three declared on the vendor's `health_probe` facet. A new messenger
   *  vendor is one registry entry, never an arm here. */
  const probeMessenger = async (
    declaration: MessengerVendorDeclaration,
    auth: ConnectionAuth,
  ): Promise<ConnectionHealth> => {
    const { url: template, method, auth: placement } = declaration.health_probe;
    // `resolveBearerAccessToken` is the connection layer's single credential
    // seam (bearer `token` / oauth2_refresh `current_access_token`) — reading it
    // here rather than `auth.token` directly is what lets an OAuth-auth vendor
    // (`MESSENGER_AUTH_KINDS.oauth`) join without touching this prober.
    const token = resolveBearerAccessToken(auth);
    // NB `resolveBearerAccessToken` admits a whitespace-only token (`length > 0`)
    // where the `authString` it replaces did not (`trim()`) — keep the stricter
    // guard, or a blank credential would go out on the wire instead of failing
    // closed.
    if (token === undefined || token.trim() === '') {
      // A `bearer` row with a blank/absent token is a definite misconfiguration:
      // the pre-registry arms called `authString`, which threw, and the caller
      // mapped the throw to `unknown`.
      if (auth.type === 'bearer') throw new Error('auth.token_missing');
      // Every other auth type carries no usable bearer credential — including an
      // `oauth2_refresh` row whose access token has not been minted or refreshed
      // yet (`current_access_token` is optional at enrollment). `auth_failed`
      // rather than `unknown` is load-bearing here, not cosmetic: the
      // source-freshness producer maps `auth_failed` to `permission_revoked` and
      // `unknown` to no reason at all, so downgrading it would silently drop a
      // degradation signal.
      return healthOf('auth_failed', `auth_type_${auth.type}`);
    }
    const url = placement === 'url_token'
      ? template.split(MESSENGER_PROBE_TOKEN_PLACEHOLDER).join(token)
      : template;
    // Dispatch on the declared PLACEMENT, never on the vendor (§0.5). The two header
    // placements differ by ONE word, and that word is load-bearing: Discord reads
    // `Bearer` as an OAuth2 user token, so a perfectly valid BOT token probed with
    // the wrong scheme comes back 401 and the channel reports `auth_failed` while
    // being entirely healthy — a lie indistinguishable, from the UI, from a revoked
    // credential.
    const authHeader =
      placement === 'bearer_header'
        ? `Bearer ${token}`
        : placement === 'bot_header'
          ? `Bot ${token}`
          : null;
    const botHealth = await probeJsonNotification(
      url,
      {
        method,
        ...(authHeader !== null ? { headers: { Authorization: authHeader } } : {}),
      },
      declaration.vendor,
      // Scrub unconditionally, not just for `url_token`: the rule "never echo a
      // credential we're holding" is the same either way, and a vendor that
      // reflects the token in an error body would leak it from the header
      // placement too.
      token,
    );
    if (botHealth.status !== 'ok') return botHealth;

    const config = parseStoredConfig(existing.config_json);
    const ingressMode = resolveMessengerConnectionIngressMode(declaration, config);
    if (declaration.vendor !== 'slack' || ingressMode !== 'socket') return botHealth;
    if (
      auth.type !== 'bearer'
      || typeof auth.app_token !== 'string'
      || auth.app_token.trim().length === 0
    ) {
      return healthOf('auth_failed', 'slack_app_token_missing');
    }
    return probeJsonNotification(
      'https://slack.com/api/apps.connections.open',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.app_token}` },
      },
      declaration.vendor,
      auth.app_token,
    );
  };
  const probeNotification = async (auth: ConnectionAuth): Promise<ConnectionHealth> => {
    const subtype = existing.subtype;
    // Chat transports (D-192 CORE #6): the messenger registry drives the probe.
    // The former per-vendor `case 'slack'` / `case 'telegram'` arms differed ONLY
    // in the URL, the method + where the token rode — now all three are declared
    // facts on the vendor's `health_probe` facet.
    const messenger = subtype !== undefined ? getMessengerVendorDeclaration(subtype) : null;
    if (messenger !== null) return probeMessenger(messenger, auth);

    // Everything below is a discrete notification SURFACE, not a chat transport
    // — no `@recued/transport` Transport, absent from the messenger registry by
    // construction, and neither one makes a network call.
    switch (subtype) {
      case 'in-app':
        return healthOf('ok');
      case 'email': {
        // The `email` notification connection is a façade over a warehouse
        // mail instance (D-127): it carries no transport of its own —
        // `config.sender_mail_instance` names the `data.mail.<instance>` whose
        // IMAP/SMTP/gmail/graph provider does the actual delivery, and the
        // send path (`connection-notification.ts`) hard-fails when it's
        // missing. The connection-handler can't reach the mail collection to
        // network-probe that provider (its creds live encrypted in the mail
        // collection, not on this record), so this is a CONFIG-readiness check
        // — consistent with the `in-app` arm above + the D-163
        // `ChannelReadinessProbe`, both of which treat "configured + adapter
        // wired" as ready rather than network-verified. A missing
        // `sender_mail_instance` is a definite misconfiguration the send path
        // would reject, so it surfaces as `unreachable` (the channel can't
        // deliver) rather than `unknown`. No credential is read here, so the
        // health string never leaks one.
        let senderInstance: unknown;
        try {
          senderInstance = readConfig()['sender_mail_instance'];
        } catch {
          return healthOf('unknown', 'email_config_unreadable');
        }
        // The send path forwards the EXACT (untrimmed) value as the mail-
        // instance lookup key (connection-notification.ts), and enrollment
        // doesn't canonicalize it — so a missing, blank, OR surrounding-
        // whitespace value would fail the collection lookup at send time.
        // Surface all three as `unreachable` here rather than a misleading
        // `ok` (a probe must predict what send would do).
        if (
          typeof senderInstance !== 'string' ||
          senderInstance.trim() === '' ||
          senderInstance.trim() !== senderInstance
        ) {
          return healthOf('unreachable', 'email_no_sender_mail_instance');
        }
        return healthOf('ok');
      }
      // `smtp` / `gmail` / `graph` are NOT enrollable notification subtypes —
      // enrollment validates against NOTIFICATION_SUBTYPES (the declared
      // messenger vendors + `email` + `in-app`), so a connection carrying one of
      // those can't exist here and they fall through to the `default` `unknown`
      // arm. Their real IMAP/SMTP/gmail/graph providers live in the mail
      // collection, reached via the `email` façade above.
      default:
        return healthOf('unknown', `subtype_${String(subtype ?? 'missing')}_probe_not_implemented`);
    }
  };
  let health: PersistedProbeHealth;
  let authCiphertext = existing.auth_ciphertext;
  let probedAuthType: ConnectionAuth['type'] | undefined;
  let probedAuth: ConnectionAuth | undefined;
  let apiAccessCheckKey: string | undefined;
  /** The scopes this check read from a key that reports them: a list, `null`
   *  when it could not read them, `undefined` when this check does not own the
   *  row's scopes (they came from a sign-in, or nothing reads them). */
  let probedGrantedScopes: string[] | null | undefined;
  let nativeRenewed = false;
  let nativeRenewalFailed = false;
  if (!deps.getEncryptionKey) {
    health = healthOf('unknown');
  } else {
    const key = deps.getEncryptionKey();
    if (!key) {
      health = healthOf('unknown', 'vault_locked');
    } else {
      const checkedKey = (): Uint8Array => key;
      try {
        const auth = await decodeAuthFromStorage(
          existing.auth_ciphertext,
          { kind, name },
          checkedKey,
        );
        probedAuthType = auth.type;
        probedAuth = auth;
        const ensureFreshAuth = createEnsureFreshAuth({
          fetchImpl: deps.resolveFetch ?? globalThis.fetch,
          now: () => now,
          ...(deps.auditLog
            ? {
                onRuntimeBaseIssue: makeConnectionRuntimeBaseIssueSink(
                  deps.auditLog,
                  () => now,
                ),
              }
            : {}),
          persistAuth: async (_row, newAuth, configPatch) => {
            if (newAuth.type === 'oauth2_refresh' && newAuth.native_credential_id && deps.store.persistRefreshedAuth) {
              try {
                await persistNativeOAuthRenewal({ store: deps.store, encode: encodeAuthForStorage, decode: decodeAuthFromStorage,
                  key: deps.getEncryptionKey, now: deps.now ?? Date.now, onRenewal: changes => {
                    const change = changes.find(c => c.previous.pk === existing.pk);
                    if (change && connectionRowFingerprint(change.previous) === probeSnapshot) {
                      probeSnapshot = connectionRowFingerprint(change.current); connectionUpdatedAt = change.current.updated_at;
                    }
                  } }, existing, newAuth, configPatch);
                nativeRenewed = true;
              } catch (error) { nativeRenewalFailed = true; throw error; }
              // Persist before the refresh flight ends, even if a later health
              // check fails. The final row fence still rejects owner edits.
              if (configPatch !== undefined) configJson = JSON.stringify({ ...readConfig(), base_url: configPatch.base_url });
              return;
            }
            authCiphertext = await encodeAuthForStorage(
              newAuth,
              { kind, name },
              checkedKey,
            );
            if (configPatch !== undefined) {
              configJson = JSON.stringify({
                ...readConfig(),
                base_url: configPatch.base_url,
              });
            }
          },
        });
        switch (kind) {
          case 'api': {
            if (readConfig().vendor === 's3') {
              if (auth.type !== 'basic') { health = healthOf('auth_failed', 's3_access_key_pair_required'); break; }
              try {
                // HeadBucket checks the bucket, independently of the folder
                // syntax that remote backup object names currently support.
                const description = describeS3BackupConnection({ ...existing, config_json: configJson, subresource_path: '/' });
                const s3 = createS3Client({ config: { ...description.config, access_key: auth.username, secret_key: auth.password },
                  fetcher: (url, init) => (deps.resolveFetch ?? fetch)(url, { method: init.method, headers: init.headers, signal: init.signal, redirect: 'manual' }) });
                await s3.headBucket(); health = healthOf('ok');
              } catch (error) {
                health = error instanceof S3Error && (error.status === 401 || error.status === 403)
                  ? healthOf('auth_failed', 's3_probe_rejected') : healthOf('unreachable', 's3_bucket_unavailable');
              }
              break;
            }
            if (auth.type === 'atproto_session') {
              try {
                let liveAuth = await ensureFreshAuth(existing, auth);
                probedAuth = liveAuth;
                health = await probeApi(
                  liveAuth,
                  '/xrpc/com.atproto.server.getSession',
                );
                // AT Protocol tokens are opaque and carry no honest local
                // expiry. A 401 is therefore the freshness signal: force one
                // refresh/login through the same production gate, persist the
                // rotated pair, and probe once more.
                if (health.status === 'auth_failed'
                  && health.last_error === 'http_status_401') {
                  if (liveAuth.type !== 'atproto_session') {
                    throw new Error('atproto_session_exchange_changed_auth_type');
                  }
                  const retryAuth = { ...liveAuth };
                  delete retryAuth.current_access_token;
                  liveAuth = await ensureFreshAuth(existing, retryAuth);
                  probedAuth = liveAuth;
                  health = await probeApi(
                    liveAuth,
                    '/xrpc/com.atproto.server.getSession',
                  );
                }
              } catch (err) {
                health = credentialExchangeFailureHealth(
                  err,
                  'atproto_session_exchange_failed',
                );
              }
              break;
            }
            if (
              auth.type === 'oauth2_refresh'
              || auth.type === 'oauth2_client_credentials'
            ) {
              try {
                // A stored refresh token is not itself usable at the API. Run
                // the same freshness/exchange gate as live execution so a
                // manual probe—and credential rotation in particular—verifies
                // the provider-issued replacement rather than failing on a
                // missing cached access token. The gate's persist callback
                // restamps the rotated token pair in the row written below.
                // D-443 — an account that hands out its own keys proves the sign-in by handing out a new
                // one. Its front page proves nothing: Zendesk's and Shopify's open without any key.
                const own = auth.type === 'oauth2_client_credentials' && accountHandsOutKeys(resolveVendorFromConnection(existing));
                const liveAuth = await ensureFreshAuth(existing, own ? { ...auth, current_access_token: undefined } : auth);
                probedAuth = liveAuth;
                health = own ? healthOf('ok') : await probeApi(liveAuth);
              } catch (err) {
                health = credentialExchangeFailureHealth(err, 'token_exchange_failed');
              }
              break;
            }
            health = await probeApi(auth);
            // A pasted key has no sign-in to record its scopes, so its check
            // reads them where the vendor can say. The list always describes
            // the key this check read: a check that could not read it (a
            // refused key, a vendor that would not say) leaves none, so a
            // replaced key never shows its predecessor's scopes.
            if (auth.type === 'bearer') {
              const scopePath = vendorBearerScopePath(resolveVendorFromConnection(existing));
              if (scopePath !== undefined) {
                probedGrantedScopes = health.status === 'ok' && health.last_error === undefined
                  ? (await readBearerScopes(auth, scopePath)) ?? null
                  : null;
              }
            }
            break;
          }
          case 'mcp': {
            if (
              auth.type === 'oauth2_refresh'
              || auth.type === 'oauth2_client_credentials'
            ) {
              try {
                health = await probeMcp(await ensureFreshAuth(existing, auth));
              } catch (err) {
                health = credentialExchangeFailureHealth(err, 'token_exchange_failed');
              }
            } else {
              health = await probeMcp(auth);
            }
            break;
          }
          case 'notification': {
            // Declared messenger auth kinds currently resolve only to directly
            // usable bearer credentials; an OAuth-shaped notification row is
            // unreachable through enrollment and must keep the fail-closed
            // `auth_type_*` result rather than attempting an exchange.
            health = await probeNotification(auth);
            break;
          }
        }
      } catch (err) {
        health = healthOf('unknown', errorMessage(err));
      }
    }
  }
  if (nativeRenewalFailed) health = healthOf('unknown', 'native_oauth_renewal_not_saved');
  const currentBeforeWrite = deps.store.get(kind, name);
  if (
    currentBeforeWrite === null
    || connectionRowFingerprint(currentBeforeWrite) !== probeSnapshot
  ) {
    throw new RpcError(
      'conflict',
      'This connection changed while Recued was checking it. The newer saved connection was preserved; check that current version again.',
      409,
      'collection.connection.probe',
      { existing_credential_preserved: true },
    );
  }
  if (postSafeStopLineage !== null) {
    const latestAttemptBeforeWrite =
      deps.store.getLatestCredentialRotationAttempt?.(kind, name) ?? null;
    if (
      latestAttemptBeforeWrite?.attempt_id !== postSafeStopLineage.attemptId
      || latestAttemptBeforeWrite.status !== 'failed'
      || latestAttemptBeforeWrite.safe_stop_acknowledged_at
        !== postSafeStopLineage.acknowledgedAt
    ) {
      throw new RpcError(
        'conflict',
        'Credential recovery changed while Recued was checking this connection. The saved connection was preserved; reload its current recovery state before checking again.',
        409,
        'collection.connection.probe',
        { existing_credential_preserved: true },
      );
    }
  }
  if (kind === 'api' && probedAuth) {
    try {
      const base = readConfig().base_url;
      if (typeof base === 'string') {
        if (!apiAccessCheckKey) {
          const path = probedAuth.type === 'atproto_session' ? '/xrpc/com.atproto.server.getSession' : vendorProbePath(resolveVendorFromConnection(existing));
          apiAccessCheckKey = connectionApiAccessKey(path === undefined ? 'HEAD' : 'GET', path === undefined ? base : composeApiUrl(base, path).toString());
        }
        const observation = health.status === 'ok' || health.status === 'auth_failed' || health.status === 'unreachable'
          ? { key: apiAccessCheckKey, status: health.status, at: now, verified: health.access_verified_at !== undefined } : undefined;
        health = { ...health, access_check_key: apiAccessCheckKey,
          ...recordConnectionAccessEvidence(currentBeforeWrite.health_json, connectionAccessAuthority(probedAuth, base), observation) };
      }
    } catch { /* Malformed setup cannot create resource-level access proof. */ }
  }
  // Stopped while it ran (`opts.signal`): what it saw, its health and any
  // scopes it read from the key, was cut short and is not the connection's, so
  // the row keeps its own. A credential it renewed meanwhile is still written —
  // the provider may already have retired the one it replaced.
  const cutShort = stop?.aborted === true;
  if (cutShort) probedGrantedScopes = undefined;
  const mintable = !cutShort && kind === 'mcp' && health.status === 'ok' && capturedDescriptors !== undefined
    ? mintableMcpDescriptors(deps, currentBeforeWrite, capturedDescriptors) : undefined;
  const mintableHashes = mintable?.dropped.length
    ? mintable.kept.map(mcpToolDescriptorFingerprint).sort() : health.tool_hashes;
  const healthJsonFor = (row: ConnectionRow): string | undefined =>
    cutShort ? row.health_json
      : kind === 'mcp' ? mcpProbeHealthJson(row.health_json, health, mintableHashes) : JSON.stringify(health);
  if (nativeRenewed) {
    const latest = deps.store.get(kind, name)!;
    deps.store.upsert({ ...latest, health_json: healthJsonFor(latest),
      ...(probedGrantedScopes === undefined ? {} : { granted_scopes_json: probedGrantedScopes === null ? undefined : JSON.stringify(probedGrantedScopes) }) });
  } else deps.store.upsert({
    name,
    kind,
    ...(existing.subtype !== undefined ? { subtype: existing.subtype } : {}),
    display_name: existing.display_name,
    ...(existing.publisher_id !== undefined ? { publisher_id: existing.publisher_id } : {}),
    config_json: configJson,
    auth_ciphertext: authCiphertext,
    enrolled_at: existing.enrolled_at,
    updated_at: connectionUpdatedAt,
    ...(existing.last_used_at !== undefined ? { last_used_at: existing.last_used_at } : {}),
    health_json: healthJsonFor(currentBeforeWrite),
    // D-165 P3.path-picker — preserve the scope across a probe re-stamp.
    ...(existing.subresource_path !== undefined ? { subresource_path: existing.subresource_path } : {}),
    // granted-scopes — preserve the coverage set across a probe re-stamp,
    // unless this check is what reads it (a key that reports its own scopes).
    ...(probedGrantedScopes === undefined
      ? (existing.granted_scopes_json !== undefined
        ? { granted_scopes_json: existing.granted_scopes_json }
        : {})
      : probedGrantedScopes === null
        ? {}
        : { granted_scopes_json: JSON.stringify(probedGrantedScopes) }),
  });
  const credentialCorrection = health.status === 'auth_failed'
    && probedAuthType !== undefined
    ? connectionCredentialRejectionCorrection(probedAuthType)
    : null;
  const {
    post_safe_stop_verification: _privatePostSafeStopLineage,
    access_check_key: _privateApiResource,
    access_authority: _privateAccessAuthority,
    access_checks: _privateAccessChecks,
    access_checks_complete: _privateAccessChecksComplete,
    ...publicHealth
  } = health;
  return {
    health: publicHealth,
    connection_updated_at: connectionUpdatedAt,
    ...(credentialCorrection !== null
      ? { credential_correction: credentialCorrection }
      : {}),
    ...(capturedDescriptors !== undefined ? { descriptors: capturedDescriptors } : {}),
  };
};

/** A probe can renew a rotating token, then persist it after its access check.
 * Keep that entire interval under the same lease as saved-app rotation. */
export const handleConnectionProbe: typeof probeConnection = async (deps, args, opts) => {
  const a = ensureRecordArgs('collection.connection.probe', args);
  const name = ensureName('collection.connection.probe', a.name);
  const kind = ensureKind('collection.connection.probe', a.kind);
  return kind === 'api' && deps.store.withCredentialLease
    ? deps.store.withCredentialLease([name], () => probeConnection(deps, args, opts))
    : probeConnection(deps, args, opts);
};

/** D-225 Slice 2 — is this connection's generated pack still current?
 *
 *  🔑 **Runs with NO probe.** Both sides are already at rest: the current side
 *  is `ConnectionHealth.tool_hashes` (persisted at the last probe), the minted
 *  side derives from the installed pack's own bindings. So a connections list
 *  can render a badge per row without touching the network — a badge that cost
 *  a live probe per row would either not exist or would be stale anyway.
 *
 *  ⛔ **`unknown` is a distinct status, and that is the point.** A connection
 *  never probed since `tool_hashes` landed has NO current side to compare, and
 *  reporting `current` for it would be a false all-clear on exactly the
 *  connections most likely to have drifted — the ones nobody has looked at.
 *  Absent evidence is not evidence of absence, so it gets its own answer.
 *
 *  ⚠ Drift is reported as HASH COUNTS, not tool names. The hashes name nothing
 *  a caller can act on directly; resolving them to tools requires a probe, and
 *  that is `mcpPackPreview`'s job. The badge says "something changed, re-review"
 *  — which is the whole decision it exists to prompt. */
export const handleMcpPackStatus = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<{
  pack_slug: string;
  status: 'no_pack' | 'unknown' | 'current' | 'drifted';
  added: number;
  removed: number;
  last_probed_at?: number;
  /** The curated catalogs serving this connection instead of a generated pack. */
  covered_by?: string[];
}> => {
  const a = ensureRecordArgs('collection.connection.mcpPackStatus', args);
  const name = ensureName('collection.connection.mcpPackStatus', a.name);
  const kind = ensureKind('collection.connection.mcpPackStatus', a.kind);
  if (kind !== 'mcp') {
    throw new RpcError(
      'bad_request',
      `collection.connection.mcpPackStatus: only an mcp connection can back a generated pack (got '${kind}')`,
    );
  }
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `collection.connection.mcpPackStatus: no ${kind} connection named '${name}'`,
    );
  }
  const pack_slug = await mcpGeneratedPackSlug({ kind, name });
  // D-225 amendment — a curated pack serves this connection, so it has no
  // generated pack by design: say which pack serves it rather than offering one.
  const covered_by = deps.curatedCatalogsFor?.(name, pack_slug) ?? [];
  if (covered_by.length > 0) {
    return { pack_slug, status: 'no_pack', added: 0, removed: 0, covered_by };
  }
  // ⛔ "cannot look up" and "looked up, found nothing" are DIFFERENT FACTS.
  // Collapsing them would make a host with no manifest registry report
  // `no_pack` for connections that DO have one — the same false-negative
  // mistake as reporting `current` for a connection never probed, just
  // pointing the other way.
  if (deps.getInstalledCatalog === undefined) {
    return { pack_slug, status: 'unknown', added: 0, removed: 0 };
  }
  const catalog = deps.getInstalledCatalog(pack_slug);
  if (catalog === null) {
    // Looked, found none — the resting state after an enrollment where the
    // owner never finished the chain. A real answer, and not drift.
    return { pack_slug, status: 'no_pack', added: 0, removed: 0 };
  }

  let health: { tool_hashes?: unknown; last_probed_at?: unknown } | null = null;
  try {
    health = JSON.parse(existing.health_json ?? 'null') as ConnectionHealth | null;
  } catch {
    // Older rows may lack a valid health snapshot.
  }
  const observation = readMcpToolObservation(existing.health_json);
  const current = observation?.hashes ?? health?.tool_hashes;
  const last_probed_at = observation?.observed_at ?? (typeof health?.last_probed_at === 'number'
    ? health.last_probed_at
    : undefined);
  if (!Array.isArray(current) || current.some((h) => typeof h !== 'string')) {
    return {
      pack_slug,
      status: 'unknown',
      added: 0,
      removed: 0,
      ...(last_probed_at !== undefined ? { last_probed_at } : {}),
    };
  }

  const minted = await mcpMintedHashesFromCatalog(catalog);
  const drift = mcpToolsDriftFromHashes(minted, current as string[]);
  const drifted = drift.added.length > 0 || drift.removed.length > 0;
  return {
    pack_slug,
    status: drifted ? 'drifted' : 'current',
    added: drift.added.length,
    removed: drift.removed.length,
    ...(last_probed_at !== undefined ? { last_probed_at } : {}),
  };
};

const mintableMcpDescriptors = (
  deps: ConnectionRpcDeps,
  row: ConnectionRow | null,
  descriptors: McpToolDescriptor[],
) => {
  const config = row ? parseStoredConfig(row.config_json) : {};
  const raw = config[MCP_PEER_CONTRACT_CONFIG_KEY];
  const peerContractId = typeof raw === 'string' ? raw.trim() : '';
  const exposed = peerContractId ? deps.exposedToolNamesForPeerContract?.(peerContractId) ?? [] : [];
  return subtractReflectedMcpTools(descriptors, exposed);
};

/** D-225 auto-mint — probe an mcp connection and hand back the tools this
 *  server may actually mint from it.
 *
 *  ⛔⛔ **THE LOOPBACK SUBTRACTION HAPPENS HERE, BEFORE ANY CALLER SEES A
 *  DESCRIPTOR** — so the preview, the owner's commit and the auto-mint all
 *  reason about the same list. That is not tidiness: `mcpPackCommit`'s
 *  `reviewed_ops` TOCTOU guard compares what the owner reviewed against a fresh
 *  probe, so a filter applied on only one of the two paths would make every
 *  commit fail `conflict` with a message about the server's tools changing —
 *  blaming the third party for our own asymmetry.
 *
 *  ⚠ `dropped` is returned, not swallowed. A tool that vanished from the review
 *  screen with no explanation is indistinguishable from a server that stopped
 *  publishing it. */
const probeMintableDescriptors = async (
  deps: ConnectionRpcDeps,
  method: string,
  connection: { name: string; kind: ConnectionKind },
): Promise<{ descriptors: McpToolDescriptor[]; dropped: McpToolDescriptor[] }> => {
  const { health, descriptors } = await handleConnectionProbe(deps, connection);
  const row = deps.store.get(connection.kind, connection.name);
  if (health.status !== 'ok' || descriptors === undefined) {
    // ⛔ Fail rather than offer an empty list. A probe that did not succeed tells
    // us nothing about the server's tools, and zero rows would read as "this
    // server has no tools" — which an owner could Save believing they reviewed it.
    const { command } = (row === null ? {} : connectionViewFromRow(row)) as { command?: string };
    const why = health.status === 'unknown' ? `It could not be checked${health.last_error ? ` (${health.last_error})` : ''}.`
      : mcpUnreadReason(health.last_error ?? '', command, deps.programStartMs ?? 10_000);
    throw new RpcError('unavailable', `Recued could not read this server's tools. ${why}`, undefined, method);
  }
  const { kept, dropped } = mintableMcpDescriptors(deps, row, descriptors);
  return { descriptors: kept, dropped };
};

/** D-228 slice 3 — install a generated pack AND carry the owner's existing
 *  classifications onto it, as one step.
 *
 *  ⛔ ONE PLACE, because there are TWO mint paths — the enrol-time auto-mint and
 *  the owner's explicit Save — and a carry-over wired into only one of them
 *  produces a server where the same tool asks for approval or does not depending
 *  on which route minted it. That is the § 234.4p.16d shape (a second caller
 *  built without a field) and this is the shared step that forecloses it. */
const applyGeneratedPackInstall = async (
  deps: ConnectionRpcDeps,
  connection_name: string,
  manifest: Record<string, unknown>,
  install_scope?: unknown,
): Promise<void> => {
  await deps.installGeneratedPack!(manifest, install_scope);
  // ⚠ AFTER the install, never before: the carry-over reads the INSTALLED
  // catalog to resolve each operation's spec hash, so a row written first would
  // stamp a hash for an operation that does not exist yet.
  deps.carryMcpToolClassifications?.({
    connection_name,
    pack_slug: String(manifest.slug),
  });
};

/** D-225 auto-mint — the outcome of a FIRST mint. Three states, kept apart on
 *  purpose: a mint that did not happen because there was already a pack is a
 *  different fact from one that could not happen yet, and only the second is
 *  worth retrying. */
export type McpFirstMintOutcome =
  | {
      status: 'minted';
      pack_slug: string;
      operations: number;
      /** How many reflected tools the loopback diff removed before minting. */
      reflected_dropped: number;
    }
  | {
      status: 'skipped';
      /** `already_installed` — this connection has a pack; a RE-mint is the
       *  owner's decision (see the header). `installer_unavailable` /
       *  `catalog_lookup_unavailable` — a partial host that cannot install or
       *  cannot tell whether a pack exists. */
      reason: 'already_installed' | 'installer_unavailable' | 'catalog_lookup_unavailable'
        /** A curated marketplace pack is bound to this connection and serves its
         *  tools; it supersedes a generated pack (`mcp-curated-pack.ts`). */
        | 'curated_pack_installed';
      pack_slug: string;
    }
  | { status: 'deferred'; pack_slug: string; reason: string };

/** D-225 auto-mint — mint an mcp connection's pack WITHOUT an owner Save, exactly
 *  once, and only when there is no pack yet.
 *
 *  ⛔⛔ **FIRST MINT AND RE-MINT ARE DIFFERENT IN KIND, and this function only
 *  ever does the first.** `mcp-tools-drift-probe` states the governing principle
 *  — *"auto-applying a re-mint would hand a third party the ability to change
 *  what it may do on the owner's server by editing its own `tools/list`. The
 *  probe writes a HASH; only the owner writes a GRANT."* That is a rule about
 *  RE-minting: it forbids letting a third party EDIT PAST an authorization the
 *  owner already gave.
 *
 *  A first mint has no such authorization to edit past, and grants nothing of its
 *  own: every generated op is `write` + `ask` with `grant_default: off`
 *  (`GENERATED_RISK`), and since § 234.4p.16e every Tier-P op is
 *  owner-default-only, so the pack installs INERT and reaches no door until the
 *  owner names an op. What auto-mint replaces is a Save that only ever created a
 *  declaration; the consent step — the grant — is untouched and still the
 *  owner's.
 *
 *  ⇒ The pack-exists check is not an optimisation. It is the whole boundary, so
 *  it is enforced here rather than at each call site, and a host that CANNOT
 *  check (`getInstalledCatalog` absent) refuses rather than guesses.
 *
 *  ⚠ NO `reviewed_ops` guard, and none is needed: nobody reviewed. That guard
 *  exists so a commit installs the tool set the owner was LOOKING at; here there
 *  is no such claim to protect, and the fresh probe is by definition current.
 *
 *  ⚠ NO `install_scope`, deliberately — that argument carries the owner's
 *  install-point grant selection, and auto-mint has no owner in the loop to make
 *  one. Omitting it takes `packs.install`'s fail-closed default. */
export const firstMintGeneratedPack = async (
  deps: ConnectionRpcDeps,
  connection: { name: string; kind: 'mcp' },
): Promise<McpFirstMintOutcome> => {
  const pack_slug = await mcpGeneratedPackSlug(connection);
  if ((deps.curatedCatalogsFor?.(connection.name, pack_slug) ?? []).length > 0) {
    return { status: 'skipped', reason: 'curated_pack_installed', pack_slug };
  }
  if (!deps.installGeneratedPack) {
    return { status: 'skipped', reason: 'installer_unavailable', pack_slug };
  }
  if (deps.getInstalledCatalog === undefined) {
    // "Cannot look up" is not "looked, found nothing" — the same distinction
    // `mcpPackStatus` keeps, pointed the same way. Guessing `no pack` here would
    // turn every enroll into an unattended RE-mint on a host with no registry.
    return { status: 'skipped', reason: 'catalog_lookup_unavailable', pack_slug };
  }
  if (deps.getInstalledCatalog(pack_slug) !== null) {
    return { status: 'skipped', reason: 'already_installed', pack_slug };
  }

  try {
    // ⚠ NOT AN RPC NAME: this path has no rpc of its own, and naming a method
    // that does not exist would send the next reader looking for a handler.
    const { descriptors, dropped } = await probeMintableDescriptors(
      deps,
      'generated-pack auto-mint',
      connection,
    );
    const manifest = await mcpPackManifest({ connection, descriptors });
    await applyGeneratedPackInstall(deps, connection.name, manifest);
    return {
      status: 'minted',
      pack_slug: String(manifest.slug),
      operations: descriptors.length,
      reflected_dropped: dropped.length,
    };
  } catch (err) {
    // ⛔ NEVER FATAL TO THE CALLER. The enroll must land even when the server is
    // unreachable — that is the case the retry sweep exists for — and a failed
    // mint leaves the connection at `no_pack`, which is exactly the state the
    // sweep looks for. Returning the reason rather than throwing is what lets
    // the enroll response say "enrolled, pack pending" honestly.
    return {
      status: 'deferred',
      pack_slug,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
};

/** D-225 Slice 2 — install the generated pack. The **Save** of the owner's
 *  enrollment chain.
 *
 *  ⛔ **It does NOT write risk/approval rulings, deliberately.** Those go
 *  through the existing `contract.ownerOperation.*` rpc, which enforces
 *  `isApprovalBelowRiskFloor` and refuses a risk downgrade without
 *  `confirm_risk_downgrade` — and whose refusal payload enumerates what the
 *  downgrade unlocks. A commit path that wrote rulings itself would either
 *  duplicate those gates (and drift from them) or bypass them, and bypassing is
 *  exactly how a third-party server's tools would end up auto-running without
 *  anyone having confirmed it. So: this installs a pack whose every op is
 *  `write` + `ask` with `grant_default: off` — inert until the owner tunes it in
 *  pack detail, through the gated path built for that.
 *
 *  ⛔ **`reviewed_ops` is a TOCTOU guard, not bookkeeping.** The owner reviewed
 *  ONE tool set and is authorizing THAT one; between preview and Save the server
 *  can add, remove or reshape a tool. Because an op id is a hash of
 *  `{name, input_schema}`, comparing the freshly-probed id set against what the
 *  client reviewed is exactly "is this still the server state I showed you" —
 *  no extra machinery. A divergence REFUSES and asks for a re-review rather
 *  than installing something the owner never saw. */
export const handleMcpPackCommit = async (
  deps: ConnectionRpcDeps,
  args: {
    name: string;
    kind: ConnectionKind;
    reviewed_ops: string[];
    /** D-228 slice 3 — the install-point grant selection, forwarded verbatim to
     *  `packs.install`. Absent ⇒ its fail-closed default. */
    install_scope?: unknown;
  },
): Promise<{ pack_slug: string; operations: number }> => {
  const a = ensureRecordArgs('collection.connection.mcpPackCommit', args);
  const name = ensureName('collection.connection.mcpPackCommit', a.name);
  const kind = ensureKind('collection.connection.mcpPackCommit', a.kind);
  if (kind !== 'mcp') {
    throw new RpcError(
      'bad_request',
      `collection.connection.mcpPackCommit: only an mcp connection can back a generated pack (got '${kind}')`,
    );
  }
  const reviewed = a.reviewed_ops;
  if (!Array.isArray(reviewed) || reviewed.some((op) => typeof op !== 'string')) {
    throw new RpcError(
      'bad_request',
      'collection.connection.mcpPackCommit: reviewed_ops must be an array of operation ids',
    );
  }
  if (!deps.installGeneratedPack) {
    throw new RpcError(
      'unavailable',
      'collection.connection.mcpPackCommit: no pack installer is wired on this host',
    );
  }
  const curated = deps.curatedCatalogsFor?.(name, await mcpGeneratedPackSlug({ kind, name })) ?? [];
  if (curated.length > 0) {
    throw new RpcError(
      'conflict',
      `collection.connection.mcpPackCommit: '${name}' is served by an installed pack (${curated.join(', ')}), `
        + 'which replaces a generated pack. Manage its actions on that pack.',
    );
  }

  // ⛔ The SAME probe + loopback subtraction the preview ran. See
  // `probeMintableDescriptors` on why an asymmetry here would surface as a
  // `conflict` blaming the third party.
  const { descriptors } = await probeMintableDescriptors(
    deps,
    'collection.connection.mcpPackCommit',
    { name, kind },
  );

  const rows = await mcpPackReviewRows(descriptors);
  const fresh = rows.map((r) => r.op).sort();
  const seen = [...(reviewed as string[])].sort();
  if (fresh.length !== seen.length || fresh.some((op, i) => op !== seen[i])) {
    throw new RpcError(
      'conflict',
      `collection.connection.mcpPackCommit: the server's tools changed since you reviewed them `
        + `(${fresh.length} now, ${seen.length} reviewed). Re-open the review so you are `
        + 'authorizing what the server actually offers.',
    );
  }

  const manifest = await mcpPackManifest({ connection: { kind, name }, descriptors });
  // D-228 slice 3 — the install-point grant selection rides through to
  // `packs.install`. Absent ⇒ unchanged behaviour (authored read defaults only);
  // present ⇒ the owner's choice at the moment they are looking at the tool
  // list, which is the same consent step an ordinary pack install has.
  //
  // ⚠ GRANTS, NOT RULINGS. D-225 slice 2f settled that `mcpPackCommit` writes
  // no RULINGS — risk/approval tuning stays in the gated editor so it cannot
  // duplicate or bypass `confirm_risk_downgrade`. This is the other axis: a
  // grant says *may you ever*, a ruling says *does THIS call hold*. Threading
  // one does not reopen the other.
  await applyGeneratedPackInstall(deps, name, manifest, a.install_scope);
  return { pack_slug: String(manifest.slug), operations: rows.length };
};

/** D-225 Slice 2 — the pack-detail review screen's data source.
 *
 *  The owner's chain is: `#connections → mcp → create → success` → THIS →
 *  adjust risk & approval → Save. Nothing is installed here; this is the form.
 *
 *  🔑 It PROBES rather than reading a stored snapshot. The owner is about to
 *  classify what a server can do, so they must be classifying what it says NOW —
 *  a cached list could be older than the last time the server changed, and the
 *  whole point of the screen is that the owner saw what they consented to.
 *
 *  ⛔ Every returned row's `stored` value is `write` / `ask`, whatever the
 *  server claims about itself. See `mcpPackReviewRows`: a hint that reached the
 *  stored value would let a Save-without-reading hand a third party auto-run
 *  permission, chosen by the server. */
export const handleMcpPackPreview = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<{
  pack_slug: string;
  connection: { kind: string; name: string };
  rows: McpPackReviewRow[];
  changes?: import('@recued/contracts').McpPackChangeReview;
  /** D-225 auto-mint — tools the loopback diff removed because they are this
   *  server's own, coming back through the peer. Named so the review screen can
   *  say why a tool the peer advertises is not on the form. */
  reflected_dropped?: string[];
  /** D-294 — where a re-review starts, for a pack already installed. */
  current_access?: InstallAccessTier;
  current_audience?: InstallAudienceSelection;
}> => {
  const a = ensureRecordArgs('collection.connection.mcpPackPreview', args);
  const name = ensureName('collection.connection.mcpPackPreview', a.name);
  const kind = ensureKind('collection.connection.mcpPackPreview', a.kind);
  if (kind !== 'mcp') {
    throw new RpcError(
      'bad_request',
      `collection.connection.mcpPackPreview: only an mcp connection can back a generated pack (got '${kind}')`,
    );
  }
  const { descriptors, dropped } = await probeMintableDescriptors(
    deps,
    'collection.connection.mcpPackPreview',
    { name, kind },
  );
  const packSlug = await mcpGeneratedPackSlug({ kind, name });
  const current = deps.currentGeneratedPackChoices?.(packSlug) ?? null;
  const catalog = deps.getInstalledCatalog?.(packSlug);
  return {
    pack_slug: packSlug,
    connection: { kind, name },
    rows: await mcpPackReviewRows(descriptors),
    ...(catalog?.author === GENERATED_PACK_PUBLISHER
      ? { changes: buildMcpPackChangeReview(catalog, descriptors, deps.mcpPackChangeSources) } : {}),
    ...(dropped.length > 0 ? { reflected_dropped: dropped.map((d) => d.name) } : {}),
    ...(current?.access !== undefined ? { current_access: current.access } : {}),
    ...(current !== null ? { current_audience: current.audience } : {}),
  };
};

const connectionUpsertFromRow = (row: ConnectionRow): ConnectionUpsert => ({
  name: row.name,
  kind: row.kind,
  ...(row.subtype !== undefined ? { subtype: row.subtype } : {}),
  display_name: row.display_name,
  ...(row.publisher_id !== undefined ? { publisher_id: row.publisher_id } : {}),
  config_json: row.config_json,
  auth_ciphertext: row.auth_ciphertext,
  enrolled_at: row.enrolled_at,
  updated_at: row.updated_at,
  ...(row.last_used_at !== undefined ? { last_used_at: row.last_used_at } : {}),
  ...(row.health_json !== undefined ? { health_json: row.health_json } : {}),
  ...(row.subresource_path !== undefined ? { subresource_path: row.subresource_path } : {}),
  ...(row.granted_scopes_json !== undefined
    ? { granted_scopes_json: row.granted_scopes_json }
    : {}),
});

/** An in-memory, one-row store used to run the ordinary update validator and
 * the production probe without firing a durable write or any store observer.
 * Only a verified candidate is copied into the real store. */
const isolatedConnectionStore = (
  seed: ConnectionRow,
): { store: ConnectionStoreSqlite; current: () => ConnectionRow } => {
  let row = { ...seed };
  const matches = (kind: ConnectionKind, name: string): boolean =>
    row.kind === kind && row.name === name;
  const store: ConnectionStoreSqlite = {
    clearGrantedScopes: (names) => {
      if (row.kind === 'api' && names.includes(row.name)) {
        const { granted_scopes_json: ignored, ...remaining } = row; void ignored;
        row = remaining;
      }
    },
    upsert: (input) => {
      row = { pk: connectionRowKey(input.kind, input.name), ...input };
      return row;
    },
    // D-232 § 22 — health-only write, mirroring the SQLite store's single-column
    // UPDATE (no `updated_at` bump: an observation about the row, not a change).
    setHealth: (kind, name, health_json) => {
      if (!matches(kind, name)) return false;
      row = { ...row, health_json };
      return true;
    },
    get: (kind, name) => (matches(kind, name) ? { ...row } : null),
    list: (query) => (query?.kind === undefined || query.kind === row.kind ? [{ ...row }] : []),
    listSince: (since) => (row.updated_at > since ? [{ ...row }] : []),
    delete: () => false,
    count: () => 1,
    addOnUpsert: () => () => {},
    addOnDelete: () => () => {},
    addBeforeDelete: () => () => {},
  };
  return { store, current: () => ({ ...row }) };
};

/** Compare every durable field, not only `updated_at`: injected clocks and
 * same-millisecond writes can legitimately share a timestamp. This closes the
 * verify-await-write race without requiring the SQLite store to grow a CAS API. */
const connectionRowFingerprint = (row: ConnectionRow, ignoreObservations = false): string => JSON.stringify([
  row.pk,
  row.kind,
  row.name,
  row.subtype,
  row.display_name,
  row.publisher_id,
  row.config_json,
  row.auth_ciphertext,
  row.enrolled_at,
  row.updated_at,
  ignoreObservations ? undefined : row.last_used_at,
  ignoreObservations ? undefined : row.health_json,
  row.subresource_path,
  row.granted_scopes_json,
]);

const assertCredentialRotationSnapshotIsCurrent = (
  method: string,
  store: ConnectionStoreSqlite,
  kind: ConnectionKind,
  name: string,
  snapshot: string,
  ignoreObservations = false,
): void => {
  const current = store.get(kind, name);
  if (current !== null && connectionRowFingerprint(current, ignoreObservations) === snapshot) return;
  throw new RpcError(
    'conflict',
    'This connection changed while Recued was preparing or verifying the replacement. Nothing from this attempt was saved; review the latest connection and try again.',
    409,
    method,
    { existing_credential_preserved: true },
  );
};

/** Project an owner-supplied replacement down to durable credential material.
 * Cached access/session tokens are server-derived state, not proof that the
 * submitted refresh token, client secret, or app password still works. Letting
 * a caller supply them would allow a fresh-looking cache to skip the exchange
 * and make an invalid durable replacement appear verified. Rebuilding every
 * variant also drops unknown surplus fields before encryption. */
const credentialCandidateFromOwnerInput = (auth: ConnectionAuth): ConnectionAuth => {
  switch (auth.type) {
    case 'managed_oauth':
      return { ...auth }; // D-322 — receipt verified before any replacement is stored.
    case 'none':
      return { type: 'none' };
    case 'bearer':
      return {
        type: 'bearer',
        token: auth.token,
        ...(auth.app_token !== undefined ? { app_token: auth.app_token } : {}),
      };
    case 'basic':
      return { type: 'basic', username: auth.username, password: auth.password };
    case 'header':
      return {
        type: 'header',
        headers: auth.headers.map(({ header_name, value }) => ({ header_name, value })),
      };
    case 'query':
      return { type: 'query', param_name: auth.param_name, value: auth.value };
    case 'oauth2_refresh':
      return {
        type: 'oauth2_refresh',
        ...(auth.required_scopes !== undefined ? { required_scopes: [...auth.required_scopes] } : {}),
        refresh_token: auth.refresh_token,
        client_id: auth.client_id,
        ...(auth.client_secret !== undefined ? { client_secret: auth.client_secret } : {}),
        token_endpoint: auth.token_endpoint,
        ...(auth.token_auth_style !== undefined
          ? { token_auth_style: auth.token_auth_style }
          : {}),
      };
    case 'oauth2_client_credentials':
      return {
        type: 'oauth2_client_credentials',
        client_id: auth.client_id,
        client_secret: auth.client_secret,
        token_endpoint: auth.token_endpoint,
        ...(auth.token_auth_style !== undefined
          ? { token_auth_style: auth.token_auth_style }
          : {}),
        ...(auth.scope !== undefined ? { scope: auth.scope } : {}),
      };
    case 'atproto_session':
      return {
        type: 'atproto_session',
        identifier: auth.identifier,
        app_password: auth.app_password,
      };
    /** Both halves are owner-typed and neither is server-derived: a signature is
     *  recomputed from scratch on every call, so unlike the token-bearing types
     *  there is no cached state here that could make a stale credential look
     *  verified. Rebuilt anyway, to drop surplus fields before encryption. */
    case 'request_signature':
      return {
        type: 'request_signature',
        scheme: auth.scheme,
        api_key: auth.api_key,
        secret_key: auth.secret_key,
      };
    /** Entirely owner-typed, no server-derived cache — same posture as
     *  `request_signature`. Rebuilt entry by entry so surplus fields on an
     *  entry are dropped before encryption, not just surplus fields on the
     *  auth object. */
    case 'body_field':
      return {
        type: 'body_field',
        fields: auth.fields.map(({ field_name, value }) => ({ field_name, value })),
      };
    case 'env':
      return {
        type: 'env',
        variables: auth.variables.map(({ env_name, value }) => ({ env_name, value })),
      };
  }
};

/** A negative-control credential for generic API/MCP probes. A successful
 * candidate request is not proof when the configured endpoint is public and
 * ignores authentication; only a matching request with an intentionally wrong
 * static credential being rejected establishes that the check discriminates.
 * Renewable credentials are already proven by their token/session exchange. */
const invalidCredentialControlFor = (auth: ConnectionAuth): ConnectionAuth | null => {
  const invalid = 'recued-intentionally-invalid-credential';
  switch (auth.type) {
    case 'managed_oauth':
      return null;
    case 'bearer':
      return { type: 'bearer', token: invalid };
    case 'basic':
      return { type: 'basic', username: invalid, password: invalid };
    case 'header':
      return {
        type: 'header',
        headers: auth.headers.map(({ header_name }) => ({ header_name, value: invalid })),
      };
    case 'query':
      return { type: 'query', param_name: auth.param_name, value: invalid };
    /** ⚠ Corrupt the SECRET, not the api key. Binance rejects an unknown
     *  `X-MBX-APIKEY` with a distinct error before it ever checks the
     *  signature, so a wrong key would prove the endpoint validates keys — not
     *  that it validates SIGNATURES, which is the thing this control has to
     *  discriminate. A valid key with a wrong secret fails at signature
     *  verification, which is the negative this probe needs. */
    case 'request_signature':
      return { ...auth, secret_key: invalid };
    /** ⛔ NO CONTROL IS POSSIBLE, and returning one would be worse than
     *  returning none. The generic probe is a GET/HEAD with no body, so a
     *  corrupted body credential would never reach the wire — the control
     *  request and the candidate request would be byte-identical, and a
     *  "control was rejected" result would be measuring something else
     *  entirely. `probeApi` reports `unknown` for this type for the same
     *  reason; the credential is proven by the first operation that sends it. */
    case 'body_field':
    /** Nor for a local program: most start and list their tools without looking at
     *  the key, so a wrong one would pass here too, and no key could ever be
     *  replaced. */
    case 'env':
    case 'none':
    case 'oauth2_refresh':
    case 'oauth2_client_credentials':
    case 'atproto_session':
      return null;
  }
};

const credentialVerificationFailureMessage = (
  status: ConnectionHealth['status'],
): string => {
  if (status === 'auth_failed') {
    return 'The provider rejected the replacement credentials. Your saved connection was not changed.';
  }
  if (status === 'unreachable') {
    return "Recued couldn't complete the provider check for the replacement credentials. Your saved connection was not changed.";
  }
  return "Recued couldn't confirm the replacement credentials. Your saved connection was not changed.";
};

type CredentialRotationRecoveryStore = Required<Pick<
  ConnectionStoreSqlite,
  | 'claimCredentialRotationAttempt'
  | 'getCredentialRotationAttempt'
  | 'completeCredentialRotationAttempt'
  | 'failCredentialRotationAttempt'
>>;

const ensureCredentialRotationAttemptId = (
  method: string,
  value: unknown,
): string => {
  if (
    typeof value !== 'string'
    || !CONNECTION_CREDENTIAL_ROTATION_ATTEMPT_ID_REGEX.test(value)
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: attempt_id must be an opaque 16-128 character id`,
      400,
      method,
    );
  }
  return value;
};

const credentialRotationRecoveryStore = (
  method: string,
  store: ConnectionStoreSqlite,
): CredentialRotationRecoveryStore => {
  if (
    store.claimCredentialRotationAttempt === undefined
    || store.getCredentialRotationAttempt === undefined
    || store.completeCredentialRotationAttempt === undefined
    || store.failCredentialRotationAttempt === undefined
  ) {
    throw new RpcError(
      'not_configured',
      'Durable credential-rotation recovery is unavailable on this server. Nothing was sent to the provider.',
      503,
      method,
    );
  }
  return store as ConnectionStoreSqlite & CredentialRotationRecoveryStore;
};

const credentialRotationFailureReason = (
  error: unknown,
): ConnectionCredentialRotationFailureReason => {
  if (error instanceof RpcError) {
    const verificationStatus = error.details?.verification_status;
    if (verificationStatus === 'auth_failed') return 'auth_failed';
    if (verificationStatus === 'unreachable') return 'unreachable';
    if (error.code === 'credential_verification_failed') return 'inconclusive';
    if (error.code === 'conflict') return 'conflict';
  }
  return 'server_error';
};

/** Reduce an authoritative auth failure to the only diagnostic distinction
 * the server can prove without retaining or parsing provider prose. */
const credentialRejectionStage = (
  error: unknown,
): ConnectionCredentialRejectionTriageStage | undefined => {
  if (
    !(error instanceof RpcError)
    || error.details?.verification_status !== 'auth_failed'
  ) return undefined;
  return error.details.reason === 'token_exchange_failed'
    || error.details.reason === 'atproto_session_exchange_failed'
    ? 'credential_exchange'
    : 'provider_probe';
};

const credentialRejectionCorrectionForAttempt = (
  kind: ConnectionKind,
  authType: ConnectionAuth['type'],
  triageStage?: ConnectionCredentialRejectionTriageStage,
  resolution?: ConnectionCredentialRejectionResolution,
) => {
  const correction = connectionCredentialRejectionCorrection(authType);
  if (correction === null || triageStage === undefined) return correction;
  const triage = connectionCredentialRejectionTriage(
    kind,
    authType,
    triageStage,
    resolution,
  );
  if (triage === null) return correction;
  return {
    ...correction,
    triage,
  };
};

/** Derive a stable opaque CAS capability without exposing the browser-minted
 * attempt id. The input id is already high-entropy; binding kind/name prevents
 * moving a token between connection identities. */
export const credentialSafeStopAcknowledgementToken = (
  attempt: Pick<
    ConnectionCredentialRotationAttemptRow,
    'attempt_id' | 'kind' | 'name'
  >,
): string => createHash('sha256')
  .update(JSON.stringify([
    'recued.connection-credential-safe-stop.v1',
    attempt.kind,
    attempt.name,
    attempt.attempt_id,
  ]))
  .digest('hex');

const credentialSafeStopFromAttempt = (
  attempt: ConnectionCredentialRotationAttemptRow | null,
  includeAcknowledged = false,
): ConnectionCredentialRotationSafeStop | null => {
  if (
    attempt?.status !== 'failed'
    || attempt.failure_reason !== 'auth_failed'
    || attempt.auth_type === undefined
    || attempt.auth_rejection_resolution
      !== 'regenerate_credential_or_contact_admin'
    || (
      !includeAcknowledged
      && attempt.safe_stop_acknowledged_at !== undefined
    )
  ) return null;
  const correction = credentialRejectionCorrectionForAttempt(
    attempt.kind,
    attempt.auth_type,
    attempt.auth_rejection_triage_stage,
    attempt.auth_rejection_resolution,
  );
  if (
    correction?.triage?.resolution
      !== 'regenerate_credential_or_contact_admin'
  ) return null;
  return {
    finished_at: attempt.finished_at,
    correction,
    acknowledgement_token: credentialSafeStopAcknowledgementToken(attempt),
  };
};

const recordedCredentialRotationError = (
  method: string,
  reason: ConnectionCredentialRotationFailureReason,
  kind?: ConnectionKind,
  authType?: ConnectionAuth['type'],
  triageStage?: ConnectionCredentialRejectionTriageStage,
  resolution?: ConnectionCredentialRejectionResolution,
): RpcError => {
  if (reason === 'auth_failed') {
    const correction = kind === undefined || authType === undefined
      ? null
      : credentialRejectionCorrectionForAttempt(
          kind,
          authType,
          triageStage,
          resolution,
        );
    return new RpcError(
      'credential_verification_failed',
      credentialVerificationFailureMessage('auth_failed'),
      422,
      method,
      {
        verification_status: 'auth_failed',
        existing_credential_preserved: true,
        ...(correction !== null ? { correction } : {}),
      },
    );
  }
  if (reason === 'unreachable') {
    return new RpcError(
      'credential_verification_failed',
      credentialVerificationFailureMessage('unreachable'),
      422,
      method,
      { verification_status: 'unreachable', existing_credential_preserved: true },
    );
  }
  if (reason === 'inconclusive') {
    return new RpcError(
      'credential_verification_failed',
      credentialVerificationFailureMessage('unknown'),
      422,
      method,
      { verification_status: 'unknown', existing_credential_preserved: true },
    );
  }
  if (reason === 'conflict') {
    return new RpcError(
      'conflict',
      'This connection changed while Recued was verifying the replacement. Nothing from this attempt was saved; review the latest connection and try again.',
      409,
      method,
      { existing_credential_preserved: true },
    );
  }
  return new RpcError(
    'credential_rotation_failed',
    'The replacement did not complete. Your saved connection was not changed; review it before trying again.',
    500,
    method,
    { existing_credential_preserved: true },
  );
};

const credentialRotationOutcomeFromAttempt = (
  attempt: ConnectionCredentialRotationAttemptRow | null,
  safeStopStillCurrent: boolean,
): ConnectionCredentialRotationOutcome => {
  if (attempt === null) return { status: 'not_found' };
  if (attempt.status === 'pending') {
    return { status: 'pending', started_at: attempt.started_at };
  }
  if (attempt.status === 'succeeded') {
    return {
      status: 'succeeded',
      started_at: attempt.started_at,
      verification: attempt.verification,
    };
  }
  const correction = attempt.failure_reason === 'auth_failed'
    && attempt.auth_type !== undefined
    ? credentialRejectionCorrectionForAttempt(
        attempt.kind,
        attempt.auth_type,
        attempt.auth_rejection_triage_stage,
        attempt.safe_stop_acknowledged_at === undefined
          && safeStopStillCurrent
          ? attempt.auth_rejection_resolution
          : undefined,
      )
    : null;
  return {
    status: 'failed',
    started_at: attempt.started_at,
    finished_at: attempt.finished_at,
    reason: attempt.failure_reason,
    ...(correction !== null ? { correction } : {}),
    ...(attempt.safe_stop_acknowledged_at !== undefined
      && safeStopStillCurrent
      ? { safe_stop_acknowledged_at: attempt.safe_stop_acknowledged_at }
      : {}),
  };
};

/** Verify-before-swap credential rotation.
 *
 * The ordinary update and probe handlers run against an isolated candidate row,
 * so their validation, OAuth exchange, transport behavior, and secret redaction
 * remain the single source of truth. The real row is written exactly once—and
 * only after a green probe and an unchanged-snapshot check. */
export const handleConnectionRotateCredentials = async (
  deps: ConnectionRpcDeps,
  args: {
    attempt_id: string;
    name: string;
    kind: ConnectionKind;
    patch: {
      display_name?: string;
      config?: Record<string, unknown>;
      auth: ConnectionAuth;
    };
    expected_updated_at?: number;
    granted_scopes?: string[];
    /** Optional companion trigger edit from the same form. It is applied to
     * the isolated candidate and commits in the credential's single swap. */
    match_patterns?: MessageMatchPattern[];
  },
  internal: { authenticationSwitch?: { verificationUrl: string; impactFingerprint?: string; beforeSwap?(): void;
    direct?: { verify(): Promise<void>; beforeSwap(): void; consume(): void } } } = {},
): Promise<{
  connection: ConnectionView;
  verification: ConnectionCredentialVerification;
}> => {
  const method = 'collection.connection.rotateCredentials';
  const a = ensureRecordArgs(method, args);
  const attemptId = ensureCredentialRotationAttemptId(method, a.attempt_id);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  if (!isRecord(a.patch) || a.patch.auth === undefined) {
    throw new RpcError(
      'bad_request',
      `${method}: patch.auth is required`,
      400,
      method,
    );
  }
  // Validate before constructing the candidate so malformed auth and unsafe
  // OAuth destinations fail without ever entering a network path.
  const editedConfig = a.patch.config ?? parseStoredConfig(deps.store.get(kind, name)?.config_json ?? '{}');
  const checkedAuth = ensureAuth(method, atAccountAddress(method, kind, editedConfig, a.patch.auth),
    internal.authenticationSwitch?.direct !== undefined);
  let auth = internal.authenticationSwitch?.direct && checkedAuth.type === 'oauth2_refresh'
    ? checkedAuth : credentialCandidateFromOwnerInput(checkedAuth);
  if (auth.type === 'managed_oauth' && !internal.authenticationSwitch) throw new RpcError('bad_request', 'Use managed OAuth reauthorization to replace this broker credential.');
  if (internal.authenticationSwitch && (kind !== 'api' || auth.type !== 'managed_oauth' && !(auth.type === 'oauth2_refresh' && internal.authenticationSwitch.direct))) {
    throw new RpcError('bad_request', 'A reviewed OAuth authorization is required for this switch.');
  }
  // ⚠ NO kind gate here, deliberately. An earlier draft added one and no
  // mutation could make it bite: this handler reaches the credential store
  // through `handleConnectionUpdate`, which already runs `ensureSigningAuthKind`
  // — and it does so BEFORE the provider is contacted, so the earlier check
  // bought nothing but a second place to keep in step. One chokepoint, on the
  // path every credential write goes through.
  const expectedUpdatedAt = ensureExpectedConnectionUpdatedAt(
    method,
    a.expected_updated_at,
  );
  const grantedScopes = ensureGrantedScopes(method, a.granted_scopes);
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `${method}: no ${kind} connection named '${name}'`,
      404,
      method,
    );
  }
  if (auth.type === 'oauth2_refresh' && auth.required_scopes === undefined) {
    const previous = await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey);
    if (previous.type === 'oauth2_refresh' && previous.required_scopes !== undefined) auth = { ...auth, required_scopes: [...previous.required_scopes] };
  }
  // D-418: a program can hold several values, and none of them can be read back. So
  // the owner enters the ones that change, and the rest stay.
  if (auth.type === 'env') {
    const previous = await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey);
    if (previous.type === 'env') {
      const entered = new Map(auth.variables.map((variable) => [variable.env_name, variable]));
      auth = ensureAuth(method, { type: 'env', variables: [
        ...previous.variables.map((variable) => entered.get(variable.env_name) ?? variable),
        ...auth.variables.filter(({ env_name }) => !previous.variables.some((kept) => kept.env_name === env_name)),
      ] });
    }
  }
  let candidateConfig = a.patch.config;
  if (a.match_patterns !== undefined) {
    ensureValidMatchPatterns(method, {
      [MESSAGE_MATCH_CONFIG_KEY]: a.match_patterns,
    });
    const baseConfig = candidateConfig === undefined
      ? parseStoredConfig(existing.config_json)
      : ensureConfig(method, candidateConfig);
    // Keep `[]` explicit: ordinary update preserves an omitted reserved field,
    // while an explicit empty list is the atomic "clear triggers" instruction.
    candidateConfig = {
      ...baseConfig,
      [MESSAGE_MATCH_CONFIG_KEY]: a.match_patterns,
    };
  }
  // Rotation replaces the WHOLE auth envelope, so a Slack Socket Mode row whose
  // replacement carries only the bot token would drop `app_token` and take its
  // ingress down — the supervisor stops the runner and reports `invalid`, with
  // nothing to restart it. Enroll and update both hold this invariant; hold it
  // on the third write path too, before the attempt is claimed or any network
  // call runs. The config that governs is the candidate when the rotation
  // patches one, otherwise the stored row's.
  ensureMessengerIngressCredentials(
    method,
    existing.subtype,
    candidateConfig === undefined
      ? parseStoredConfig(existing.config_json)
      : ensureConfig(method, candidateConfig),
    auth,
  );
  const snapshot = connectionRowFingerprint(existing, internal.authenticationSwitch !== undefined);
  const recoveryStore = credentialRotationRecoveryStore(method, deps.store);
  // A repeated attempt id resolves its durable outcome even though a
  // successful first attempt necessarily advanced the row revision beyond the
  // editor's original expectation. Only a genuinely new attempt is CAS-gated.
  if (recoveryStore.getCredentialRotationAttempt(attemptId) === null) {
    assertConnectionEditorIsCurrent(method, expectedUpdatedAt, existing);
  }
  const startedAt = deps.now?.() ?? Date.now();
  const previousAuth = kind === 'api' && deps.store.authenticationRepairHistory
    ? await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey) : undefined;
  const claim = recoveryStore.claimCredentialRotationAttempt({
    attempt_id: attemptId,
    kind,
    name,
    started_at: startedAt,
    ...(previousAuth ? { repair: {
      action: internal.authenticationSwitch ? 'switch_authentication' as const : auth.type === 'oauth2_refresh'
        ? previousAuth.type === 'oauth2_refresh' && auth.saved_oauth_app && previousAuth.saved_oauth_app
          && (auth.saved_oauth_app.id !== previousAuth.saved_oauth_app.id || auth.saved_oauth_app.issuer !== previousAuth.saved_oauth_app.issuer)
          ? 'switch_oauth_app' as const : 'reauthorize' as const : 'replace_credentials' as const,
      from: repairMethod(deps, previousAuth), to: repairMethod(deps, auth),
      targets: [{ kind: 'connection' as const, name }, ...deps.authenticationRepairTargets?.(name) ?? []],
    } } : {}),
  });
  if (!claim.claimed) {
    if (claim.attempt.attempt_id !== attemptId) {
      throw new RpcError(
        'credential_rotation_owned_elsewhere',
        `Another credential replacement for ${kind}/${name} is already being checked. Wait for that outcome before taking over.`,
        409,
        method,
        { existing_credential_preserved: true },
      );
    }
    if (claim.attempt.kind !== kind || claim.attempt.name !== name) {
      throw new RpcError(
        'conflict',
        'This credential-replacement attempt id has already been used. Start a fresh replacement.',
        409,
        method,
      );
    }
    if (claim.attempt.status === 'succeeded') {
      if (internal.authenticationSwitch?.direct && auth.type === 'oauth2_refresh') {
        const savedAuth = await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey);
        if (claim.attempt.verification.auth_type !== 'oauth2_refresh' || savedAuth.type !== 'oauth2_refresh'
          || savedAuth.native_credential_id !== auth.native_credential_id
          || JSON.stringify(credentialCandidateFromOwnerInput(savedAuth)) !== JSON.stringify(credentialCandidateFromOwnerInput(auth))) {
          throw new RpcError('conflict', 'This switch attempt already completed for another authentication. Reopen the current connection before starting a new attempt.');
        }
      }
      if (internal.authenticationSwitch && auth.type === 'managed_oauth') {
        const savedAuth = await decodeAuthFromStorage(existing.auth_ciphertext, { kind, name }, deps.getEncryptionKey);
        if (claim.attempt.verification.auth_type !== 'managed_oauth' || savedAuth.type !== 'managed_oauth'
          || savedAuth.broker_profile_id !== auth.broker_profile_id || savedAuth.integration_id !== auth.integration_id
          || savedAuth.connection_id !== auth.connection_id || savedAuth.target_origin !== auth.target_origin
          || JSON.stringify(savedAuth.requested_scopes) !== JSON.stringify(auth.requested_scopes)
          || JSON.stringify(savedAuth.required_scopes) !== JSON.stringify(auth.required_scopes)) {
          throw new RpcError('conflict', 'This switch attempt already completed for another authentication. Reopen the current connection before starting a new attempt.');
        }
      }
      return {
        connection: connectionViewFromRow(existing),
        verification: claim.attempt.verification,
      };
    }
    if (claim.attempt.status === 'failed') {
      const latestAttempt = deps.store.getLatestCredentialRotationAttempt?.(
        claim.attempt.kind,
        claim.attempt.name,
      );
      const safeStopStillCurrent =
        claim.attempt.safe_stop_acknowledged_at === undefined
        && latestAttempt?.attempt_id === claim.attempt.attempt_id;
      throw recordedCredentialRotationError(
        method,
        claim.attempt.failure_reason,
        claim.attempt.kind,
        claim.attempt.auth_type,
        claim.attempt.auth_rejection_triage_stage,
        safeStopStillCurrent
          ? claim.attempt.auth_rejection_resolution
          : undefined,
      );
    }
    throw new RpcError(
      'credential_rotation_in_progress',
      'This credential replacement is still being checked. Wait for its outcome instead of retrying it.',
      409,
      method,
    );
  }

  let committed = false;
  try {
    // The first editor check happens before claiming. A prior owner can finish
    // between that read and this claim; revalidate after the serialized claim
    // so a queued stale contender never sends a second credential to the
    // provider merely to discover the conflict at the final commit fence.
    assertCredentialRotationSnapshotIsCurrent(
      method,
      deps.store,
      kind,
      name,
      snapshot,
      internal.authenticationSwitch !== undefined,
    );
    await internal.authenticationSwitch?.direct?.verify();
    if (internal.authenticationSwitch?.impactFingerprint !== undefined && auth.type === 'managed_oauth') {
      const service = requireManagedOAuth(deps);
      if (!service.verifyImpact) throw new RpcError('not_configured', 'Account impact review is unavailable.');
      await service.verifyImpact(auth, internal.authenticationSwitch.impactFingerprint);
    }
    const isolated = isolatedConnectionStore(existing);
    await handleConnectionUpdate(
      { ...deps, store: isolated.store },
      {
        name,
        kind,
        patch: {
          ...(a.patch.display_name !== undefined
            ? { display_name: a.patch.display_name as string }
            : {}),
          ...(candidateConfig !== undefined
            ? { config: candidateConfig as Record<string, unknown> }
            : {}),
          auth,
        },
      },
      { allowCredentialCandidate: true, ...(internal.authenticationSwitch ? { managedSwitchCandidate: true as const } : {}) },
    );
    const fileHealth = internal.authenticationSwitch ? await deps.managedOAuth?.verifyFileSourceSwitch?.(name, auth) : undefined;
    const health = fileHealth ?? (internal.authenticationSwitch?.direct && auth.type === 'oauth2_refresh'
      ? await verifyDirectOAuthAccess({ fetchImpl: deps.resolveFetch ?? globalThis.fetch.bind(globalThis), now: deps.now ?? Date.now }, auth, internal.authenticationSwitch.verificationUrl)
      : internal.authenticationSwitch && auth.type === 'managed_oauth'
      ? await verifyManagedOAuthAccess({ broker: requireManagedOAuth(deps),
          fetchImpl: deps.resolveFetch ?? globalThis.fetch.bind(globalThis), now: deps.now ?? Date.now,
        }, auth, internal.authenticationSwitch.verificationUrl)
      : (await handleConnectionProbe({ ...deps, store: isolated.store }, { name, kind })).health);
    if (internal.authenticationSwitch) isolated.store.setHealth(kind, name, JSON.stringify(health));
    // Ordinary health treats any non-auth HTTP response as "reachable" and
    // records e.g. `http_status_500` alongside status=ok. That is useful for a
    // row probe but is not strong enough to authorize a credential swap: only a
    // clean provider check counts as verified.
    const verificationStatus = health.status === 'ok' && health.last_error !== undefined
      ? 'unknown'
      : health.status;
    if (verificationStatus !== 'ok') {
      const correction = verificationStatus === 'auth_failed'
        ? credentialRejectionCorrectionForAttempt(kind, auth.type)
        : null;
      throw new RpcError(
        'credential_verification_failed',
        credentialVerificationFailureMessage(verificationStatus),
        422,
        method,
        {
          verification_status: verificationStatus,
          ...(health.last_error !== undefined ? { reason: health.last_error } : {}),
          existing_credential_preserved: true,
          ...(correction !== null ? { correction } : {}),
        },
      );
    }

    const controlAuth = kind === 'api' || kind === 'mcp'
      ? invalidCredentialControlFor(auth)
      : null;
    if (controlAuth !== null) {
      const control = isolatedConnectionStore(isolated.current());
      await handleConnectionUpdate(
        { ...deps, store: control.store },
        { name, kind, patch: { auth: controlAuth } },
        { allowCredentialCandidate: true },
      );
      const { health: controlHealth } = await handleConnectionProbe(
        { ...deps, store: control.store },
        { name, kind },
      );
      if (controlHealth.status !== 'auth_failed') {
        throw new RpcError(
          'credential_verification_failed',
          "This connection's check also accepts an invalid credential, so Recued cannot safely replace the current one. Your saved connection was not changed. Use an endpoint that requires authentication, then try again.",
          422,
          method,
          {
            verification_status: 'unknown',
            reason: 'credential_check_did_not_require_auth',
            existing_credential_preserved: true,
          },
        );
      }
    }

    let candidate = isolated.current();
    if (internal.authenticationSwitch?.direct) candidate = { ...candidate, granted_scopes_json: undefined };
    if (grantedScopes !== undefined) {
      candidate = {
        ...candidate,
        granted_scopes_json: JSON.stringify(grantedScopes),
      };
    }
    candidate = {
      ...candidate,
      // The verification probe can share the original row's deterministic
      // millisecond. A successful replacement is still a new editor revision.
      updated_at: Math.max(candidate.updated_at, existing.updated_at + 1),
    };
    // Decode the already-verified candidate only to project non-secret lifecycle
    // metadata into the receipt. Failure still occurs before the real write.
    const verifiedAuth = await decodeAuthFromStorage(
      candidate.auth_ciphertext,
      { kind, name },
      deps.getEncryptionKey,
    );
    if (internal.authenticationSwitch && auth.type === 'managed_oauth') {
      if (internal.authenticationSwitch.impactFingerprint !== undefined) {
        const service = requireManagedOAuth(deps);
        if (!service.verifyImpact) throw new RpcError('not_configured', 'Upgrade the server to review the account impact before switching.');
        await service.verifyImpact(auth, internal.authenticationSwitch.impactFingerprint);
      }
      await requireManagedOAuth(deps).verifySwitchAccount(auth);
    }
    await internal.authenticationSwitch?.direct?.verify();
    internal.authenticationSwitch?.direct?.beforeSwap();
    if (internal.authenticationSwitch) deps.managedOAuth?.assertFileSourceSwitchCurrent?.(name);
    internal.authenticationSwitch?.beforeSwap?.();
    assertCredentialRotationSnapshotIsCurrent(
      method,
      deps.store,
      kind,
      name,
      snapshot,
      internal.authenticationSwitch !== undefined,
    );

    const expiresAt = 'expires_at' in verifiedAuth
      && typeof verifiedAuth.expires_at === 'number'
      ? verifiedAuth.expires_at
      : undefined;
    const verification: ConnectionCredentialVerification = {
      status: 'verified',
      verified_at: health.last_probed_at ?? (deps.now?.() ?? Date.now()),
      auth_type: verifiedAuth.type,
      ...(expiresAt !== undefined ? { access_expires_at: expiresAt } : {}),
    };
    let consumeSwitchReceipt: (() => void) | undefined;
    if (internal.authenticationSwitch && auth.type === 'managed_oauth') {
      consumeSwitchReceipt = requireManagedOAuth(deps).authorizeForSave(auth, String(parseStoredConfig(existing.config_json).base_url ?? ''),
        name, deps.store.get(kind, name) ?? undefined, { consume: false, switchAuthentication: true }).consume;
    }
    if (internal.authenticationSwitch) {
      const currentUse = deps.store.get(kind, name)?.last_used_at;
      if (currentUse !== undefined) candidate = { ...candidate, last_used_at: currentUse };
    }
    const row = recoveryStore.completeCredentialRotationAttempt({
      attempt_id: attemptId,
      connection: connectionUpsertFromRow(candidate),
      verification,
      finished_at: deps.now?.() ?? Date.now(),
    });
    committed = true;
    consumeSwitchReceipt?.();
    internal.authenticationSwitch?.direct?.consume();
    if (kind === 'api') {
      try {
        deps.recipeRunnabilityBroadcast?.recomputeAndEmit();
      } catch {
        // The atomic row+receipt is already authoritative. A best-effort
        // readiness broadcast must never turn that committed success into an
        // error response that would tell the owner the opposite outcome.
      }
    }
    return {
      connection: connectionViewFromRow(row),
      verification,
    };
  } catch (error) {
    if (!committed) {
      let enrichedAuthFailure: RpcError | null = null;
      try {
        const failureReason = credentialRotationFailureReason(error);
        const authRejectionStage = failureReason === 'auth_failed'
          ? credentialRejectionStage(error)
          : undefined;
        const failedAttempt = recoveryStore.failCredentialRotationAttempt({
          attempt_id: attemptId,
          finished_at: deps.now?.() ?? Date.now(),
          reason: failureReason,
          ...(failureReason === 'auth_failed' ? { auth_type: auth.type } : {}),
          ...(authRejectionStage !== undefined
            ? { auth_rejection_stage: authRejectionStage }
            : {}),
        });
        if (
          failureReason === 'auth_failed'
          && error instanceof RpcError
          && failedAttempt.status === 'failed'
        ) {
          const correction = credentialRejectionCorrectionForAttempt(
            kind,
            auth.type,
            failedAttempt.auth_rejection_triage_stage,
            failedAttempt.auth_rejection_resolution,
          );
          enrichedAuthFailure = new RpcError(
            error.code,
            error.message,
            error.status,
            error.method,
            {
              ...error.details,
              ...(correction !== null ? { correction } : {}),
            },
          );
        }
      } catch {
        // A process/storage interruption may leave the durable claim pending.
        // Never forward the original (apparently terminal) provider error:
        // the client would retire its only recovery pointer and could blindly
        // retry while this claim remains unresolved.
        throw new RpcError(
          'credential_rotation_outcome_unknown',
          'The replacement outcome could not be recorded. Check its status before trying again.',
          503,
          method,
        );
      }
      if (enrichedAuthFailure !== null) throw enrichedAuthFailure;
    }
    throw error;
  }
};

/** Read the secret-free durable outcome for one interrupted rotation. Identity
 * must match the claimed connection; a mismatched opaque id is indistinguishable
 * from an unknown id so this read cannot enumerate another row's activity. */
export const handleConnectionCredentialRotationStatus = async (
  deps: ConnectionRpcDeps,
  args: { attempt_id: string; name: string; kind: ConnectionKind },
): Promise<{ outcome: ConnectionCredentialRotationOutcome }> => {
  const method = 'collection.connection.credentialRotationStatus';
  const a = ensureRecordArgs(method, args);
  const attemptId = ensureCredentialRotationAttemptId(method, a.attempt_id);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const recoveryStore = credentialRotationRecoveryStore(method, deps.store);
  const attempt = recoveryStore.getCredentialRotationAttempt(attemptId);
  if (attempt !== null && (attempt.kind !== kind || attempt.name !== name)) {
    return { outcome: { status: 'not_found' } };
  }
  // A receipt is exact, but its safe-stop resolution is connection-current.
  // A later terminal attempt can leave the saved row revision unchanged, so
  // row CAS alone cannot stop a reloaded owner from resurrecting an obsolete
  // administrator handoff. Suppress only the resolution unless this receipt
  // is still the latest causal claim; the underlying bounded failure remains
  // available for ordinary correction/recovery copy.
  const latest = attempt?.status === 'failed'
    ? deps.store.getLatestCredentialRotationAttempt?.(kind, name) ?? null
    : null;
  const safeStopStillCurrent = attempt?.status === 'failed'
    && latest?.attempt_id === attempt.attempt_id;
  return {
    outcome: credentialRotationOutcomeFromAttempt(
      attempt,
      safeStopStillCurrent,
    ),
  };
};

/** Connection-scoped ownership read for sibling-tab takeover. It intentionally
 * exposes neither the opaque attempt id nor any credential/provider detail.
 * An idle response projects the latest safe stop through the same bounded
 * correction contract used by receipt recovery. This lets sibling tabs pause
 * and offer the same regeneration/admin handoff from server authority rather
 * than trusting a BroadcastChannel hint. */
export const handleConnectionCredentialRotationActivity = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<{ activity: ConnectionCredentialRotationActivity }> => {
  const method = 'collection.connection.credentialRotationActivity';
  const a = ensureRecordArgs(method, args);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const readPending = deps.store.getPendingCredentialRotationAttempt;
  if (readPending === undefined) {
    throw new RpcError(
      'not_configured',
      'Connection-scoped credential-rotation ownership is unavailable on this server.',
      503,
      method,
    );
  }
  const pending = readPending.call(deps.store, kind, name);
  if (pending?.status === 'pending') {
    return { activity: { status: 'pending', started_at: pending.started_at } };
  }
  const readLatest = deps.store.getLatestCredentialRotationAttempt;
  if (readLatest === undefined) {
    // Mixed-version/narrow test stores can still answer the original ownership
    // question, but absence of this method is not evidence that no safe stop
    // exists. Omit the additive field so current clients stay fail-closed after
    // an exact safe-stop hint.
    return { activity: { status: 'idle' } };
  }
  const latest = readLatest.call(deps.store, kind, name);
  if (latest?.status === 'pending') {
    return { activity: { status: 'pending', started_at: latest.started_at } };
  }
  return {
    activity: {
      status: 'idle',
      safe_stop: credentialSafeStopFromAttempt(latest),
    },
  };
};

/** Explicitly close one exact, still-current administrator/provider handoff.
 * The token is derived from—but does not reveal—the attempt id. The store's
 * latest-row CAS remains the final boundary if a newer paired client starts or
 * finishes another attempt between this read and the write. */
export const handleConnectionAcknowledgeCredentialRotationSafeStop = async (
  deps: ConnectionRpcDeps,
  args: {
    name: string;
    kind: ConnectionKind;
    acknowledgement_token: string;
  },
): Promise<{
  acknowledgement: ConnectionCredentialRotationSafeStopAcknowledgement;
}> => {
  const method =
    'collection.connection.acknowledgeCredentialRotationSafeStop';
  const a = ensureRecordArgs(method, args);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const token = a.acknowledgement_token;
  if (
    typeof token !== 'string'
    || !CONNECTION_CREDENTIAL_SAFE_STOP_TOKEN_REGEX.test(token)
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: acknowledgement_token must be an opaque 64-character token`,
      400,
      method,
    );
  }
  const readLatest = deps.store.getLatestCredentialRotationAttempt;
  const acknowledge = deps.store.acknowledgeCredentialRotationSafeStop;
  if (readLatest === undefined || acknowledge === undefined) {
    throw new RpcError(
      'not_configured',
      'Authoritative credential safe-stop closure is unavailable on this server.',
      503,
      method,
    );
  }
  const latest = readLatest.call(deps.store, kind, name);
  const currentSafeStop = credentialSafeStopFromAttempt(latest, true);
  if (
    latest === null
    || currentSafeStop === null
    || currentSafeStop.acknowledgement_token !== token
  ) {
    return { acknowledgement: { status: 'superseded' } };
  }
  const result = acknowledge.call(deps.store, {
    attempt_id: latest.attempt_id,
    kind,
    name,
    acknowledged_at: deps.now?.() ?? Date.now(),
  });
  if (result === null) {
    return { acknowledgement: { status: 'superseded' } };
  }
  return {
    acknowledgement: {
      status: result.status,
      acknowledged_at: result.attempt.safe_stop_acknowledged_at,
    },
  };
};

/** RFC 7636 § 4.1 — a `code_verifier` is 43 to 128 unreserved characters. */
const PKCE_CODE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/** D-129 P1.2 — vendor OAuth code-exchange. The enrollment dialog
 *  drives the user through the vendor's authorize URL (P1.3 wires the
 *  in-app dance via `chrome.identity.launchWebAuthFlow` / popup
 *  window), captures the redirect `code`, and pushes it here with the
 *  user-supplied BYO Developer Portal `client_id` + `client_secret`
 *  (the privacy-axis invariant — no Recued OAuth broker, per D-062).
 *  The server exchanges the code for a refresh token via the vendor
 *  provider's `token_endpoint`, optionally introspects the freshly-
 *  minted access token to read the granted-scope set (HubSpot path,
 *  since HubSpot omits `scope` from the token response), and returns
 *  both back to the dialog so the user sees the granted scopes before
 *  clicking Save (which fires `collection.connection.enroll`). */
export const handleConnectionCompleteVendorOAuth = async (
  deps: ConnectionRpcDeps,
  args: {
    vendor: string;
    code: string;
    redirect_uri: string;
    client_id: string;
    client_secret?: string;
    oauth_app_id?: string;
    oauth_app_issuer?: import('@recued/contracts').OAuthAppIssuer;
    /** D-130 — sandbox-mode flag. When `true` and the vendor
     *  declares sandbox OAuth URLs (Salesforce), the code
     *  exchange POSTs to the sandbox token endpoint. Vendors
     *  without a sandbox split (HubSpot) ignore the flag. */
    sandbox?: boolean;
    /** PKCE `code_verifier` (RFC 7636) from a loopback dance the browser
     *  drove itself — there is no flow record to hold one. Forwarded only to
     *  a registered vendor that uses PKCE; any other never got a challenge. */
    code_verifier?: string;
    /** The company the owner chose, for a vendor whose address is made of it (QuickBooks). */
    realm_id?: string;
  },
): Promise<{ refresh_token: string; granted_scopes: string[]; instance_url?: string }> => {
  const a = ensureRecordArgs('collection.connection.completeVendorOAuth', args);
  if (typeof a.vendor !== 'string' || !a.vendor.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: vendor is required',
    );
  }
  if (typeof a.code !== 'string' || !a.code.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: code is required',
    );
  }
  if (typeof a.redirect_uri !== 'string' || !a.redirect_uri.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: redirect_uri is required',
    );
  }
  if (typeof a.client_id !== 'string' || !a.client_id.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: client_id is required',
    );
  }
  if (
    a.client_secret !== undefined &&
    (typeof a.client_secret !== 'string' || !a.client_secret.trim())
  ) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: client_secret must be non-empty when present',
    );
  }
  if (a.sandbox !== undefined && typeof a.sandbox !== 'boolean') {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: sandbox must be boolean when present',
    );
  }
  if (
    a.code_verifier !== undefined &&
    (typeof a.code_verifier !== 'string' || !PKCE_CODE_VERIFIER.test(a.code_verifier))
  ) {
    throw new RpcError(
      'bad_request',
      'collection.connection.completeVendorOAuth: code_verifier must be 43 to 128 characters of A-Z, a-z, 0-9, "-", ".", "_" or "~" when present',
    );
  }

  // R26.2-for-vendors — provider source, mirroring `startVendorOAuth` exactly.
  //
  // A REGISTERED vendor ALWAYS uses its registry config and any form-supplied
  // endpoints here are IGNORED, so they can never bypass its PKCE / secret gate
  // / sandbox split. The form-supplied path is reserved for NON-registry
  // vendors, which is the only way a loopback self-serve flow can finish: the
  // owner's server has no public HTTPS URL, so `startVendorOAuth` (which
  // requires one for its signed state + cloud forward) is unreachable, and this
  // pure-exchange rpc is what the browser can call instead once the same-origin
  // callback hands it the code.
  //
  // ⚠ Same trust boundary as `startVendorOAuth`, not a new one: the server
  // POSTs the code + client_secret to this endpoint, so it gets the identical
  // complete-HTTPS/no-userinfo/no-fragment contract, enforced server-side.
  const registered = getVendorProvider(a.vendor);
  const formAuthorizeUrl =
    typeof a.authorize_url === 'string' ? a.authorize_url.trim() : '';
  const formTokenEndpoint =
    typeof a.token_endpoint === 'string' ? a.token_endpoint.trim() : '';
  let provider;
  if (registered) {
    provider = registered;
  } else if (formAuthorizeUrl.length > 0 && formTokenEndpoint.length > 0) {
    for (const [label, raw] of [
      ['authorize_url', formAuthorizeUrl],
      ['token_endpoint', formTokenEndpoint],
    ] as const) {
      if (!isValidOAuthEndpointUrl(raw)) {
        throw new RpcError(
          'bad_request',
          `collection.connection.completeVendorOAuth: ${label} must be a complete HTTPS URL with no embedded username or password and no URL fragment`,
        );
      }
    }
    provider = buildGenericVendorProvider({
      authorize_url: formAuthorizeUrl,
      token_endpoint: formTokenEndpoint,
      scopes: [],
      vendor: a.vendor,
    });
  } else {
    throw new RpcError(
      'bad_request',
      `collection.connection.completeVendorOAuth: unknown vendor '${a.vendor}'`,
    );
  }

  if (a.oauth_app_issuer === 'google' || a.oauth_app_issuer === 'microsoft') provider = withSavedOAuthAppProvider(provider,a.oauth_app_issuer);
  const app = resolveConnectionOAuthApp({ store: deps.oauthAppConfig,issuer: a.oauth_app_issuer, app_id: a.oauth_app_id,
    client_id: a.client_id,client_secret: a.client_secret,
    ...resolveVendorOAuthEndpoints(provider,{ sandbox: a.sandbox === true }) });
  if (
    provider.oauth.client_secret_required &&
    (typeof app.client_secret !== 'string' || !app.client_secret.trim())
  ) {
    throw new RpcError(
      'bad_request',
      `collection.connection.completeVendorOAuth: vendor '${a.vendor}' requires client_secret`,
    );
  }
  // QuickBooks' address has the company in it. Without one the form keeps its placeholder, and every call goes to no company at all. Asked
  // before the exchange: a code works once.
  const company = composeRealmBaseUrl(provider, typeof a.realm_id === 'string' ? a.realm_id.trim() : '', a.sandbox === true);
  if (provider.realm_base !== undefined && company === null) {
    throw new RpcError('bad_request', `collection.connection.completeVendorOAuth: ${provider.display_name} did not say which company you chose. Authorize again.`);
  }

  try {
    const result = await completeVendorOAuth({
      provider,
      code: a.code,
      redirect_uri: a.redirect_uri,
      client_id: app.client_id,
      ...(app.client_secret !== undefined ? { client_secret: app.client_secret } : {}),
      ...(a.sandbox !== undefined ? { sandbox: a.sandbox } : {}),
      // Only the vendor whose authorize URL carried a challenge proves it.
      ...(a.code_verifier !== undefined && provider.oauth.supports_pkce === true
        ? { code_verifier: a.code_verifier }
        : {}),
      ...(deps.fetcher !== undefined ? { fetcher: deps.fetcher } : {}),
    });
    assertConnectionOAuthAppCurrent({ store: deps.oauthAppConfig,issuer: a.oauth_app_issuer, app_id: a.oauth_app_id,
      client_id: app.client_id,...resolveVendorOAuthEndpoints(provider,{ sandbox: a.sandbox === true }) },app);
    return result.instance_url === undefined && company !== null ? { ...result, instance_url: company } : result;
  } catch (e) {
    if (e instanceof VendorOAuthError) {
      throw new RpcError(
        'bad_request',
        `collection.connection.completeVendorOAuth: ${e.message}`,
        e.status,
      );
    }
    throw e;
  }
};

/** D-148 § A.12 / D-165 enroll-host #1 — vendor OAuth-start. Mints the
 *  signed `state`, builds the vendor authorize URL, and stashes the
 *  pending flow so `/oauth/complete` (slice 2) can resolve the exchange
 *  inputs. Returns the authorize URL the webclient opens + the
 *  server-identity public key it caches for the callback page. No
 *  connection row + no token is written here. */
const handleConnectionStartVendorOAuth = async (
  deps: ConnectionRpcDeps,
  args: {
    vendor: string;
    client_id: string;
    client_secret?: string;
    redirect_uri: string;
    sandbox?: boolean;
    authorize_url?: string;
    token_endpoint?: string;
    scopes?: ReadonlyArray<string>;
  },
): Promise<{
  authorize_url: string;
  flow_id: string;
  server_identity_public_key_b64: string;
  claim_secret: string;
}> => {
  const wiring = deps.vendorOAuthStart;
  if (!wiring) {
    throw new RpcError(
      'not_configured',
      'collection.connection.startVendorOAuth: vendor OAuth-start substrate not wired',
    );
  }
  const a = ensureRecordArgs('collection.connection.startVendorOAuth', args);
  if (typeof a.vendor !== 'string' || !a.vendor.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.startVendorOAuth: vendor is required',
    );
  }
  if (typeof a.client_id !== 'string' || !a.client_id.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.startVendorOAuth: client_id is required',
    );
  }
  if (typeof a.redirect_uri !== 'string' || !a.redirect_uri.trim()) {
    throw new RpcError(
      'bad_request',
      'collection.connection.startVendorOAuth: redirect_uri is required',
    );
  }
  if (
    a.client_secret !== undefined &&
    (typeof a.client_secret !== 'string' || !a.client_secret.trim())
  ) {
    throw new RpcError(
      'bad_request',
      'collection.connection.startVendorOAuth: client_secret must be non-empty when present',
    );
  }
  if (a.sandbox !== undefined && typeof a.sandbox !== 'boolean') {
    throw new RpcError(
      'bad_request',
      'collection.connection.startVendorOAuth: sandbox must be boolean when present',
    );
  }

  // R14 — provider source. A REGISTERED vendor ALWAYS uses its registry config
  // (PKCE / scopes / sandbox endpoints / secret gate / introspection); any
  // form-supplied endpoints on a registered vendor are IGNORED so they can
  // never bypass those controls. The form-supplied path is reserved for
  // non-registry vendors (the webclient labels them with the generic sentinel),
  // where we synthesize a provider from the typed authorize/token URLs + scopes.
  const registered = getVendorProvider(a.vendor);
  const formAuthorizeUrl =
    typeof a.authorize_url === 'string' ? a.authorize_url.trim() : '';
  const formTokenEndpoint =
    typeof a.token_endpoint === 'string' ? a.token_endpoint.trim() : '';
  const isFormSupplied =
    registered === null
    && formAuthorizeUrl.length > 0
    && formTokenEndpoint.length > 0;
  // Validate the client-supplied `scopes` ONCE — both branches consume it:
  // the generic form path's requested set, and (Fork 1) the registered path's
  // editable, pre-filled override. `undefined` = the client passed none.
  let requestedScopesArg: string[] | undefined;
  if (a.scopes !== undefined) {
    if (!Array.isArray(a.scopes) || a.scopes.some((s) => typeof s !== 'string')) {
      throw new RpcError(
        'bad_request',
        'collection.connection.startVendorOAuth: scopes must be an array of strings when present',
      );
    }
    requestedScopesArg = a.scopes.map((s) => s.trim()).filter((s) => s.length > 0);
  }
  const formScopes: string[] = requestedScopesArg ?? [];
  let provider;
  if (isFormSupplied) {
    // Apply the same complete-HTTPS/no-userinfo contract used by persisted
    // connection auth. The server POSTs the client_secret + auth code to
    // `token_endpoint`, so this validation cannot be browser-only.
    for (const [label, raw] of [
      ['authorize_url', formAuthorizeUrl],
      ['token_endpoint', formTokenEndpoint],
    ] as const) {
      if (!isValidOAuthEndpointUrl(raw)) {
        throw new RpcError(
          'bad_request',
          `collection.connection.startVendorOAuth: ${label} must be a complete HTTPS URL with no embedded username or password and no URL fragment`,
        );
      }
    }
    provider = buildGenericVendorProvider({
      authorize_url: formAuthorizeUrl,
      token_endpoint: formTokenEndpoint,
      scopes: formScopes,
      vendor: a.vendor,
    });
  } else if (registered) {
    // Fork 1 — request the vendor const (the non-trimmable FLOOR: it carries
    // the vendor essentials — `oauth` / `refresh_token` / `offline_access` —
    // plus the pack's read baseline, and is exactly today's requested set)
    // UNIONed with the pack scopes. Source of the pack scopes: the client's
    // explicit (pre-filled, possibly user-trimmed) set when passed — so the
    // user can DROP additions; else the server unions the installed packs'
    // needs itself (defense-in-depth + pre-B clients). The const floor is
    // always present, so trimming an essential in the editable field is a
    // no-op; only the pack additions beyond the const are trimmable.
    const packScopes =
      requestedScopesArg ?? wiring.installedPackScopeUnion?.(a.vendor) ?? [];
    // Set insertion order: the const verbatim first (so a no-pack enroll is
    // byte-identical to today), then the deduped pack additions. No sort. The
    // loopback dance asks for the same set through the same rule.
    const requested = vendorOAuthRequestedScopes(registered, packScopes);
    provider = {
      ...registered,
      oauth: { ...registered.oauth, scopes: requested },
    };
  } else {
    throw new RpcError(
      'bad_request',
      `collection.connection.startVendorOAuth: unknown vendor '${a.vendor}'`,
    );
  }
  if (a.oauth_app_issuer === 'google' || a.oauth_app_issuer === 'microsoft') provider = withSavedOAuthAppProvider(provider,a.oauth_app_issuer);
  const app = resolveConnectionOAuthApp({ store: deps.oauthAppConfig,issuer: a.oauth_app_issuer, app_id: a.oauth_app_id,
    client_id: a.client_id,client_secret: a.client_secret,
    ...resolveVendorOAuthEndpoints(provider,{ sandbox: a.sandbox === true }) });
  if (
    provider.oauth.client_secret_required &&
    (typeof app.client_secret !== 'string' || !app.client_secret.trim())
  ) {
    throw new RpcError(
      'bad_request',
      `collection.connection.startVendorOAuth: vendor '${a.vendor}' requires client_secret`,
    );
  }

  const reported = wiring.serverPublicUrl();
  const rawServerUrls = (reported === null ? [] : typeof reported === 'string' ? [reported] : [...reported])
    .filter((url) => url.trim().length > 0);
  if (rawServerUrls.length === 0) {
    throw new RpcError(
      'not_configured',
      "collection.connection.startVendorOAuth: server public URL not configured — set up your server's reachable HTTPS address (Pro subdomain or your own domain) before vendor OAuth",
    );
  }
  // Canonicalize to clean HTTPS origins BEFORE building the redirect
  // choices or signing one into the state — the cloud callback page POSTs
  // the code to `<server_url>/oauth/complete`, so a trailing slash,
  // http://, embedded credentials, or a path/query/fragment must never
  // reach that construction. The signed state + the validated choice now
  // share one canonical value.
  const serverUrls = canonicalServerPublicOrigins(rawServerUrls);
  if (serverUrls.length === 0) {
    throw new RpcError(
      'not_configured',
      `collection.connection.startVendorOAuth: server public URL is not a clean HTTPS origin (got '${rawServerUrls[0]!}') — configure it as https://<host>`,
    );
  }
  // Every one of the server's own addresses is a direct choice: a page at the
  // server's https name sends `<that origin>/oauth/complete`, and an owner
  // with a Pro address AND a custom domain may be at either. The state then
  // names the address the provider returns to; the cloud choice names the
  // preferred one.
  const choices = [...new Set(serverUrls.flatMap((url) => vendorOAuthRedirectChoices(url)))];
  const serverUrl = serverUrls.find((url) => `${url}/oauth/complete` === a.redirect_uri)
    ?? serverUrls[0]!;
  if (!choices.includes(a.redirect_uri)) {
    throw new RpcError(
      'bad_request',
      `collection.connection.startVendorOAuth: redirect_uri must be one of: ${choices.join(' | ')}`,
    );
  }

  const now = (deps.now ?? Date.now)();
  const flow_id = (wiring.newFlowId ?? defaultFlowId)();
  // Owner-binding nonce — minted here, returned ONLY on this response (to
  // the originating client), stamped into the flow record so the completion
  // result inherits it and `takeVendorOAuthResult` can gate the credential.
  const claim_secret = (wiring.newClaimSecret ?? defaultClaimSecret)();
  // PKCE verifier — minted unconditionally; `startVendorOAuth` uses it only
  // for `supports_pkce` vendors (else it's discarded). Never returned to the
  // client (server-side secret).
  const code_verifier = (wiring.newCodeVerifier ?? defaultCodeVerifier)();
  const { authorize_url, record } = startVendorOAuth({
    provider,
    client_id: app.client_id,
    ...(app.client_secret !== undefined ? { client_secret: app.client_secret } : {}),
    redirect_uri: a.redirect_uri,
    sandbox: a.sandbox === true,
    server_url: serverUrl,
    flow_id,
    claim_secret,
    code_verifier,
    now,
    sign: (bytes) => wiring.identity.signWithServerIdentity(bytes),
  });
  // Persist the form-supplied token endpoint (+ requested scopes) on the
  // record so `/oauth/complete` can exchange against it without a registry
  // lookup. Registered-vendor flows store nothing extra (the strict
  // record-shape tests assert that).
  const boundRecord: import('./connection-vendor-oauth-flow.js').VendorOAuthFlowRecord = { ...record,...(a.oauth_app_issuer === 'google' || a.oauth_app_issuer === 'microsoft'
    ? { oauth_app_issuer: a.oauth_app_issuer, ...(typeof a.oauth_app_id === 'string' ? { oauth_app_id: a.oauth_app_id } : {}) } : {}) };
  wiring.flowStore.put(
    isFormSupplied
      ? {
          ...boundRecord,
          token_endpoint: formTokenEndpoint,
          ...(formScopes.length > 0 ? { scopes: formScopes } : {}),
        }
      : boundRecord,
  );
  return {
    authorize_url,
    flow_id,
    server_identity_public_key_b64: wiring.identity.serverIdentityKey().public_key_b64,
    claim_secret,
  };
};

/** D-165 slice 3 — vendor OAuth result-claim. The owner-bound partner to
 *  `/oauth/complete`: once the completion handler stashes the exchanged
 *  credential in the result store + fires the `{ flow_id }` completion
 *  broadcast, the originating dialog claims it here by presenting the
 *  `claim_secret` the start rpc handed it. The result store consumes +
 *  returns the credential ONLY on a constant-time secret match; a
 *  mismatch (any OTHER paired client reacting to the same broadcast) or an
 *  absent / already-claimed flow returns `{ result: null }` WITHOUT
 *  consuming — so the legitimate dialog can still claim after a probe. The
 *  broadcast carries only `flow_id`, never the credential, so this rpc is
 *  the sole path the refresh token reaches a client. */
const handleConnectionTakeVendorOAuthResult = async (
  deps: ConnectionRpcDeps,
  args: { flow_id: string; claim_secret: string },
): Promise<{ result: VendorOAuthResult | null }> => {
  const method = 'collection.connection.takeVendorOAuthResult';
  const wiring = deps.vendorOAuthResult;
  if (!wiring) {
    throw new RpcError(
      'not_configured',
      `${method}: vendor OAuth result substrate not wired`,
    );
  }
  const a = ensureRecordArgs(method, args);
  if (typeof a.flow_id !== 'string' || !a.flow_id.trim()) {
    throw new RpcError('bad_request', `${method}: flow_id is required`);
  }
  if (typeof a.claim_secret !== 'string' || !a.claim_secret.trim()) {
    throw new RpcError('bad_request', `${method}: claim_secret is required`);
  }
  return { result: wiring.resultStore.take(a.flow_id, a.claim_secret) };
};

// ─────────────────── D-165 follow-on — operation-group grants ───────────────────

/** Pull the operation-grant deps or fail with a clear `not_configured` — the
 *  three grant rpcs are no-ops on surfaces that never wired a catalog (dbless
 *  harnesses, the uninitialized FileVault path). */
const requireOperationGrants = (
  deps: ConnectionRpcDeps,
  method: string,
): NonNullable<ConnectionRpcDeps['operationGrants']> => {
  if (!deps.operationGrants) {
    throw new RpcError(
      'not_configured',
      `${method}: operation-group grants are not available on this server (no catalog wired)`,
    );
  }
  return deps.operationGrants;
};

/** Validate the target is a grantable connection — an existing `api`
 *  connection whose vendor has a registered catalog (HubSpot / Salesforce /
 *  …) — and return THAT vendor's catalog manifest for the caller to validate
 *  the group against + derive the view from. Grants are keyed by connection
 *  name; refusing vendors with no catalog (and non-`api` kinds) keeps a grant
 *  from landing on, e.g., a notification connection of the same name. */
const ensureGrantableConnection = (
  deps: ConnectionRpcDeps,
  grants: NonNullable<ConnectionRpcDeps['operationGrants']>,
  method: string,
  name: string,
  kind: ConnectionKind,
): IngredientManifest => {
  if (kind !== 'api') {
    throw new RpcError(
      'bad_request',
      `${method}: operation-group grants apply to 'api' connections (got '${kind}')`,
    );
  }
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `${method}: no ${kind} connection named '${name}'`,
    );
  }
  const vendor = resolveVendorFromConnection(existing);
  // A registered vendor (config.vendor → catalog), OR — D-170 gap #2 — a private/
  // local composition catalog bound to this connection (resolved by connection name
  // via the install-recorded binding). Either yields the catalog manifest the group
  // is validated against + the view is derived from; the grant is keyed by
  // `manifest.slug` (the connection name keys the binding, the catalog keys the grant).
  const manifest =
    (vendor ? grants.getCatalogManifest(vendor) : undefined)
    ?? grants.resolveLocalCatalog?.(name)
    ?? undefined;
  if (!manifest) {
    throw new RpcError(
      'bad_request',
      `${method}: connection '${name}' has no operation catalog (vendor='${vendor ?? 'none'}'); operation-group grants require a connection with a registered vendor catalog (hubspot, salesforce) or a locally-installed composition catalog`,
    );
  }
  return manifest;
};

/** Compute the current grant view for a connection — pure read over the
 *  durable grant store + the connection's resolved catalog manifest. Used by
 *  all three rpcs (grant/revoke recompute it after mutating; list returns it
 *  directly). The manifest is resolved once per call by the caller (via
 *  `ensureGrantableConnection`) and threaded in. */
const computeOperationGroupView = (
  grants: NonNullable<ConnectionRpcDeps['operationGrants']>,
  connection_name: string,
  manifest: IngredientManifest,
): OperationGroupGrantView => {
  const granted_groups = grants.store.listUserGroups(manifest.slug, connection_name);
  // D-165 P3 — the effective view UNIONS the user-manual grants with every installed
  // pack's grants on this `(ingredient_id, connection_name)` (Path A), so re-deriving
  // the live profile after a user grant/revoke folds the pack-owned grants back in
  // rather than clobbering them (the boot seed does the identical union). Only
  // `allowed_operations` (what seeds the profile) takes the union; `granted_groups`
  // (the grant panel's per-group toggle state) stays user-manual-only.
  const allowed_operations = deriveAllowedOperations(manifest, [
    ...granted_groups,
    ...grants.store.listPackOwnedGroups(manifest.slug, connection_name),
  ]);
  const grantedSet = new Set(granted_groups);
  const groups = manifest?.operation_groups ?? {};
  const available_groups = Object.entries(groups).map(([group_id, spec]) => ({
    group_id,
    operations: [...(spec.operations ?? [])],
    ...(spec.risk_floor ? { risk_floor: spec.risk_floor } : {}),
    granted: grantedSet.has(group_id),
  }));
  return { connection_name, granted_groups, allowed_operations, available_groups };
};

/** Re-derive + write the live operation profile so the gateway's
 *  `connectionProfileResolver` sees the grant change immediately (the boot
 *  seed does the identical derivation on the next connection upsert, so the
 *  two paths stay consistent — including the `catalog_slug` stamp the gateway
 *  uses for the cross-vendor mismatch guard). Empty set ⇒ drop the profile
 *  (fail-closed).
 *
 *  ⛔ D-320 ruling 10 — A CONNECTION SERVES SEVERAL CATALOGS (the Wise suite:
 *  seven, one sign-in), each with its own set. Only `catalog_slug`'s set is
 *  re-derived; every other catalog keeps the set boot/reconcile derived, in their
 *  order and shape (`deriveConnectionOperationProfileForCatalogs`: one catalog
 *  left is a one-catalog profile, none drops it). Written as a one-catalog
 *  profile, a grant dropped the others, and their operations were refused
 *  `catalog_mismatch` until the next reconcile. */
const reseedOperationProfile = (
  grants: NonNullable<ConnectionRpcDeps['operationGrants']>,
  connection_name: string,
  allowed_operations: ReadonlyArray<string>,
  catalog_slug: string,
): void => {
  const current = grants.profileStore.get(connection_name);
  const sets = new Map<string, ConnectionCatalogGrant>(
    profileCatalogSlugs(current).map((slug) => [
      slug,
      { allowed_operations: profileForCatalog(current, slug)?.allowed_operations ?? [] },
    ]),
  );
  if (allowed_operations.length === 0) sets.delete(catalog_slug);
  else sets.set(catalog_slug, { allowed_operations: [...allowed_operations] });
  const [first, ...others] = [...sets];
  if (first === undefined) {
    grants.profileStore.delete(connection_name);
    return;
  }
  grants.profileStore.set(connection_name, {
    allowed_operations: first[1].allowed_operations,
    catalog_slug: first[0],
    ...(others.length > 0 ? { catalogs: Object.fromEntries(sets) } : {}),
  });
};

/** Validate `group_id` is declared by the connection's catalog — a grant for
 *  an undeclared group would silently add nothing (deriveAllowedOperations
 *  ignores unknown groups), so reject it up front for an actionable error. */
const ensureDeclaredGroup = (
  manifest: IngredientManifest,
  method: string,
  group_id: string,
): void => {
  const groups = manifest.operation_groups ?? {};
  if (!Object.prototype.hasOwnProperty.call(groups, group_id)) {
    throw new RpcError(
      'bad_request',
      `${method}: unknown operation group '${group_id}' (declared groups: ${Object.keys(groups).join(', ') || 'none'})`,
    );
  }
};

const ensureGroupId = (method: string, value: unknown): string => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RpcError('bad_request', `${method}: group_id is required`);
  }
  return value;
};

const handleConnectionGrantOperationGroup = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind; group_id: string },
): Promise<OperationGroupGrantView> => {
  const method = 'collection.connection.grantOperationGroup';
  const grants = requireOperationGrants(deps, method);
  const a = ensureRecordArgs(method, args);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const group_id = ensureGroupId(method, a.group_id);
  const manifest = ensureGrantableConnection(deps, grants, method, name, kind);
  ensureDeclaredGroup(manifest, method, group_id);
  grants.store.grantUserGroup(manifest.slug, name, group_id);
  const view = computeOperationGroupView(grants, name, manifest);
  reseedOperationProfile(grants, name, view.allowed_operations, manifest.slug);
  // R2 build step 4c.4 — granting an op group widens the provider's canonical
  // ops, which can flip recipes runnable; recompute + broadcast (best-effort,
  // after the profile re-seed reads correct state).
  deps.recipeRunnabilityBroadcast?.recomputeAndEmit();
  return view;
};

const handleConnectionRevokeOperationGroup = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind; group_id: string },
): Promise<OperationGroupGrantView> => {
  const method = 'collection.connection.revokeOperationGroup';
  const grants = requireOperationGrants(deps, method);
  const a = ensureRecordArgs(method, args);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const group_id = ensureGroupId(method, a.group_id);
  const manifest = ensureGrantableConnection(deps, grants, method, name, kind);
  ensureDeclaredGroup(manifest, method, group_id);
  grants.store.revokeUserGroup(manifest.slug, name, group_id);
  const view = computeOperationGroupView(grants, name, manifest);
  reseedOperationProfile(grants, name, view.allowed_operations, manifest.slug);
  // R2 build step 4c.4 — revoking an op group narrows the provider's canonical
  // ops, which can flip recipes blocked; recompute + broadcast (best-effort,
  // after the profile re-seed reads correct state).
  deps.recipeRunnabilityBroadcast?.recomputeAndEmit();
  return view;
};

const handleConnectionListOperationGroups = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<OperationGroupGrantView> => {
  const method = 'collection.connection.listOperationGroups';
  const grants = requireOperationGrants(deps, method);
  const a = ensureRecordArgs(method, args);
  const name = ensureName(method, a.name);
  const kind = ensureKind(method, a.kind);
  const manifest = ensureGrantableConnection(deps, grants, method, name, kind);
  return computeOperationGroupView(grants, name, manifest);
};

/** D-192 M4c-UI — read a connection's declared messenger `match_patterns`.
 *  A dedicated read because the field is stripped from `ConnectionView`
 *  (`CONNECTION_VIEW_RESERVED_FIELDS`) so the Settings editor cannot
 *  pre-populate from the list view. `[]` when the connection declares none. */
export const handleConnectionGetMatchPatterns = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind },
): Promise<{ match_patterns: MessageMatchPattern[] }> => {
  const a = ensureRecordArgs('collection.connection.getMatchPatterns', args);
  const name = ensureName('collection.connection.getMatchPatterns', a.name);
  const kind = ensureKind('collection.connection.getMatchPatterns', a.kind);
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `collection.connection.getMatchPatterns: no ${kind} connection named '${name}'`,
    );
  }
  return { match_patterns: readStoredMatchPatterns(existing.config_json) };
};

/** D-192 M4c-UI — set a connection's messenger `match_patterns`. MERGES the
 *  list into the stored `config_json` (preserving `channel_id` / inbound
 *  secrets / every other config field), unlike the wholesale-replace `update` —
 *  the editor never sees those stripped fields, so it must not drive a full
 *  replace. Re-validates with the same rule the enroll/update guard uses; an
 *  empty array clears the field. Echoes the saved list. */
export const handleConnectionSetMatchPatterns = async (
  deps: ConnectionRpcDeps,
  args: { name: string; kind: ConnectionKind; match_patterns: unknown },
): Promise<{ match_patterns: MessageMatchPattern[] }> => {
  const a = ensureRecordArgs('collection.connection.setMatchPatterns', args);
  const name = ensureName('collection.connection.setMatchPatterns', a.name);
  const kind = ensureKind('collection.connection.setMatchPatterns', a.kind);
  // Existence first (mirrors `update` / `getMatchPatterns`), then payload
  // validation — an invalid write never mutates the row either way.
  const existing = deps.store.get(kind, name);
  if (!existing) {
    throw new RpcError(
      'not_found',
      `collection.connection.setMatchPatterns: no ${kind} connection named '${name}'`,
    );
  }
  if (a.match_patterns === undefined) {
    throw new RpcError(
      'bad_request',
      `collection.connection.setMatchPatterns: ${MESSAGE_MATCH_CONFIG_KEY} is required`,
    );
  }
  // Same array + per-pattern validation the enroll/update write boundary runs.
  ensureValidMatchPatterns('collection.connection.setMatchPatterns', {
    [MESSAGE_MATCH_CONFIG_KEY]: a.match_patterns,
  });
  const patterns = a.match_patterns as MessageMatchPattern[];
  // Merge into the existing config — never touch other fields. A malformed
  // stored config falls back to an empty object (the row is re-homed with a
  // clean config carrying only the triggers; adapter calls surfaced the
  // malformed config already).
  const config = parseStoredConfig(existing.config_json);
  if (patterns.length === 0) {
    delete config[MESSAGE_MATCH_CONFIG_KEY];
  } else {
    config[MESSAGE_MATCH_CONFIG_KEY] = patterns;
  }
  const now = deps.now?.() ?? Date.now();
  deps.store.upsert({
    name,
    kind,
    ...(existing.subtype !== undefined ? { subtype: existing.subtype } : {}),
    display_name: existing.display_name,
    ...(existing.publisher_id !== undefined ? { publisher_id: existing.publisher_id } : {}),
    config_json: JSON.stringify(config),
    auth_ciphertext: existing.auth_ciphertext,
    enrolled_at: existing.enrolled_at,
    updated_at: now,
    ...(existing.last_used_at !== undefined ? { last_used_at: existing.last_used_at } : {}),
    ...(existing.health_json !== undefined ? { health_json: existing.health_json } : {}),
    ...(existing.subresource_path !== undefined ? { subresource_path: existing.subresource_path } : {}),
    ...(existing.granted_scopes_json !== undefined
      ? { granted_scopes_json: existing.granted_scopes_json }
      : {}),
  });
  return { match_patterns: patterns };
};

/** Read-only AI setup assistance. No store access and no mutation: request
 *  minimization + output validation live in `connection-setup-guide.ts`, while
 *  this boundary supplies the same not-configured posture as other optional
 *  connection capabilities. */
export const handleConnectionSuggestSetup = async (
  deps: ConnectionRpcDeps,
  args: unknown,
) => {
  if (deps.setupGuide === undefined) {
    throw new RpcError(
      'not_configured',
      'Set up an AI provider in Settings → AI before asking for a connection guide.',
      503,
      'collection.connection.suggestSetup',
    );
  }
  return generateConnectionSetupGuide(deps.setupGuide, args);
};

type ConnectionMethods =
  | 'collection.connection.list'
  | 'collection.connection.suggestSetup'
  | 'collection.connection.enroll'
  | 'collection.connection.update'
  | 'collection.connection.rotateCredentials'
  | 'collection.connection.credentialRotationStatus'
  | 'collection.connection.credentialRotationActivity'
  | 'collection.connection.acknowledgeCredentialRotationSafeStop'
  | 'collection.connection.delete'
  | 'collection.connection.previewPurge'
  | 'collection.connection.probe'
  | 'collection.connection.getMatchPatterns'
  | 'collection.connection.setMatchPatterns'
  | 'collection.connection.grantOperationGroup'
  | 'collection.connection.revokeOperationGroup'
  | 'collection.connection.listOperationGroups'
  | 'collection.connection.completeVendorOAuth'
  | 'collection.connection.startVendorOAuth'
  | 'collection.connection.managedOAuth'
  | 'collection.connection.takeVendorOAuthResult'
  | 'collection.connection.mcpPackPreview'
  | 'collection.connection.mcpPackCommit'
  | 'collection.connection.mcpPackStatus';

export const makeConnectionHandlers = (
  given: ConnectionRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ConnectionMethods, WsClient> | undefined => {
  if (!given) return undefined;
  // The owner waits for these. The sweeps in the background call the same functions without it.
  const deps: ConnectionRpcDeps = { programStartMs: MCP_PROGRAM_START_MS, ...given };
  // One owner-triggered guide at a time per server handler set. The webclient
  // already prevents duplicate clicks in one tab; this closes the cross-tab /
  // direct-paired-client cost race around a slow model call.
  let setupGuideInFlight = false;
  const directSwitch = deps.managedOAuth?.migrationCandidates && deps.managedOAuth.directMigrationSignature && deps.managedOAuth.previewDirectImpact
    ? createDirectOAuthSwitch({ rows: () => deps.store.list(),
        withSourceLease: (row, run) => deps.store.withCredentialLease ? deps.store.withCredentialLease([row.name], run) : run(),
        decode: r => decodeAuthFromStorage(r.auth_ciphertext, r, deps.getEncryptionKey),
        encode: (auth, name) => encodeAuthForStorage(auth, { kind: 'api', name }, deps.getEncryptionKey),
        decrypt: async (ciphertext, name) => {
          const auth = await decodeAuthFromStorage(ciphertext, { kind: 'api', name }, deps.getEncryptionKey);
          if (auth.type !== 'oauth2_refresh') throw new RpcError('conflict', 'The native OAuth review is unavailable.');
          return auth;
        },
        persistRefresh: async (previous, auth) => {
          const changes: import('./native-oauth-renewal.js').NativeOAuthRenewal[] = [];
          await persistNativeOAuthRenewal({ store: deps.store, encode: encodeAuthForStorage, decode: decodeAuthFromStorage,
            key: deps.getEncryptionKey, now: deps.now ?? Date.now, onRenewal: next => { changes.push(...next); } }, previous, auth);
          return changes;
        },
        candidates: names => deps.managedOAuth!.migrationCandidates!(names),
        signature: names => deps.managedOAuth!.directMigrationSignature!(names),
        impact: (name, auth, members) => deps.managedOAuth!.previewDirectImpact!(name, auth, members),
        fetch: deps.resolveFetch ?? globalThis.fetch, now: deps.now ?? Date.now }) : undefined;
  const applyAuthenticationSwitch = async (input: {
    auth: import('@recued/contracts').AuthenticationSwitchAuthorization; name: string; revision: number; url: string;
    attempt_id: string; impact_fingerprint?: string; beforeSwap?(): void;
  }) => {
    if (input.auth.type === 'direct_oauth' && !directSwitch) throw new RpcError('not_configured', 'Upgrade the server to switch to direct OAuth.');
    if (deps.managedOAuth?.isFileSourceSwitch?.(input.name) && !input.impact_fingerprint) {
      throw new RpcError('bad_request', 'Review the matching file source and permissions before switching authentication.');
    }
    const direct = input.auth.type === 'direct_oauth'
      ? await directSwitch!.resolve(input.auth, input.name, input.revision, input.impact_fingerprint) : undefined;
    return handleConnectionRotateCredentials(deps, { attempt_id: input.attempt_id, name: input.name, kind: 'api',
      expected_updated_at: input.revision, patch: { auth: input.auth.type === 'managed_oauth' ? input.auth : direct!.auth },
      ...(direct?.granted_scopes !== undefined ? { granted_scopes: [...direct.granted_scopes] } : {}) },
    { authenticationSwitch: { verificationUrl: input.url, impactFingerprint: input.impact_fingerprint,
        ...(direct ? { direct } : {}), ...(input.beforeSwap ? { beforeSwap: input.beforeSwap } : {}) } });
  };
  const migration = deps.managedOAuth ? createManagedOAuthMigration({
    broker: deps.managedOAuth, rows: () => deps.store.list(),
    ...(directSwitch ? { direct: directSwitch } : {}),
    fetchImpl: deps.resolveFetch ?? globalThis.fetch.bind(globalThis), now: deps.now ?? Date.now,
    apply: async input => { await applyAuthenticationSwitch(input); },
  }) : undefined;
  return {
    methods: [
      'collection.connection.list',
      'collection.connection.suggestSetup',
      'collection.connection.enroll',
      'collection.connection.update',
      'collection.connection.rotateCredentials',
      'collection.connection.credentialRotationStatus',
      'collection.connection.credentialRotationActivity',
      'collection.connection.acknowledgeCredentialRotationSafeStop',
      'collection.connection.delete',
      'collection.connection.previewPurge',
      'collection.connection.probe',
      'collection.connection.getMatchPatterns',
      'collection.connection.setMatchPatterns',
      'collection.connection.grantOperationGroup',
      'collection.connection.revokeOperationGroup',
      'collection.connection.listOperationGroups',
      'collection.connection.completeVendorOAuth',
      'collection.connection.startVendorOAuth',
      'collection.connection.managedOAuth',
      'collection.connection.takeVendorOAuthResult',
      'collection.connection.mcpPackPreview',
      'collection.connection.mcpPackCommit',
      'collection.connection.mcpPackStatus',
    ],
    handlers: {
      'collection.connection.managedOAuth': async (args) => {
        if (args && typeof args.action === 'string' && args.action.startsWith('authentication_access_')) {
          if (!deps.authenticationAccess) throw new RpcError('not_configured', 'Verify access is unavailable. Update the server and refresh.');
          return deps.authenticationAccess.handle(args as import('@recued/contracts').AuthenticationAccessRequest);
        }
        if (args?.action === 'authentication_history_export') {
          if (!isAuthenticationHistoryExportQuery(args)) throw new RpcError('bad_request', 'Choose a valid history scope and filters to export.');
          if (!deps.authenticationHistoryExport) throw new RpcError('not_configured', 'History export is unavailable. Update the server and try again.');
          return { action: args.action, report: await deps.authenticationHistoryExport(args) };
        }
        if (args?.action === 'authentication_history') {
          if (!isAuthenticationIncidentHistoryQuery(args)) throw new RpcError('bad_request', 'Choose a valid incident history filter and page.');
          if (!deps.authenticationHistory) throw new RpcError('not_configured', 'Connection incident history is unavailable. Update the server and refresh.');
          const history = await deps.authenticationHistory(args);
          return { action: args.action, history: deps.authenticationAccess ? await deps.authenticationAccess.history(history) : history };
        }
        if (args?.action === 'authentication_worklist') {
          if (!deps.authenticationRepairs) throw new RpcError('not_configured', 'Authentication repairs are unavailable on this server. Update the server and refresh.');
          const worklist = await deps.authenticationRepairs();
          return { action: args.action, worklist: deps.authenticationAccess ? await deps.authenticationAccess.worklist(worklist) : worklist };
        }
        if (args?.action === 'reauthorization_context') {
          const name = ensureName('managedOAuth.reauthorization_context', args.name);
          const revision = ensureExpectedConnectionUpdatedAt('managedOAuth.reauthorization_context', args.expected_updated_at);
          const row = deps.store.get('api', name);
          if (!row || revision === undefined || row.updated_at !== revision) throw new RpcError('conflict', 'The saved connection changed. Return to the pack and review again.');
          const snapshot = JSON.stringify(row);
          const requirementsSignature = deps.managedOAuth?.directMigrationSignature?.([name]);
          const requiredScopes = deps.managedOAuth?.reauthorizationScopes?.(name) ?? [];
          const auth = await decodeAuthFromStorage(row.auth_ciphertext, row, deps.getEncryptionKey);
          if (snapshot !== JSON.stringify(deps.store.get('api', name))
            || requirementsSignature !== deps.managedOAuth?.directMigrationSignature?.([name])) throw new RpcError('conflict', 'The saved connection or its required permissions changed while reading its OAuth app.');
          if (auth.type !== 'oauth2_refresh' && auth.type !== 'managed_oauth') throw new RpcError('bad_request', 'Choose a saved OAuth connection to reconnect.');
          return { action: 'reauthorization_context', name, updated_at: revision, auth_type: auth.type,
            ...(auth.type === 'oauth2_refresh' ? { client_id: auth.client_id, token_endpoint: auth.token_endpoint,
              required_scopes: [...new Set([...requiredScopes, ...auth.required_scopes ?? []])].sort(),
              ...(auth.saved_oauth_app ? { saved_oauth_app: auth.saved_oauth_app } : {}) } : {}) };
        }
        if (args && typeof args.action === 'string' && args.action.startsWith('collection_authentication_app_')) {
          if (!deps.collectionOAuthAppSwitch) throw new RpcError('not_configured', 'Switching saved OAuth apps is unavailable. Update the server.');
          return deps.collectionOAuthAppSwitch.handle(args as import('@recued/contracts').CollectionOAuthAppSwitchRequest);
        }
        if (args && typeof args.action === 'string' && args.action.startsWith('collection_authentication_')) {
          if (!deps.collectionAuthentication) throw new RpcError('not_configured', 'Collection authentication migration is unavailable. Upgrade the server.');
          return deps.collectionAuthentication.handle(args as import('@recued/contracts').CollectionAuthenticationRequest);
        }
        if (args?.action === 'retire_direct_authentication') {
          directSwitch?.retire(args.auth); return { action: 'retire_direct_authentication' };
        }
        if (args?.action === 'review_direct_authentication') {
          if (!directSwitch) throw new RpcError('not_configured', 'Upgrade the server to review direct OAuth authentication.');
          const auth = args.auth === undefined ? undefined : credentialCandidateFromOwnerInput(ensureAuth('managedOAuth.review_direct_authentication', args.auth));
          if (auth && auth.type !== 'oauth2_refresh') throw new RpcError('bad_request', 'A native OAuth refresh credential is required.');
          if (args.oauth_app_id !== undefined && (args.oauth_app_issuer === undefined || !auth)) throw new RpcError('bad_request', 'Choose a saved app and authorize its direct OAuth credentials.');
          const appInput = auth ? { store: deps.oauthAppConfig, issuer: args.oauth_app_issuer, app_id: args.oauth_app_id,
            client_id: auth.client_id, token_endpoint: auth.token_endpoint } : undefined;
          const app = appInput ? resolveConnectionOAuthApp({ ...appInput,
            ...(args.oauth_app_issuer === undefined && auth?.client_secret !== undefined ? { client_secret: auth.client_secret } : {}) }) : undefined;
          if (args.oauth_app_issuer !== undefined && (!auth || auth.client_secret)) throw new RpcError('bad_request', 'Choose a saved OAuth app or enter its credentials.');
          const review = await directSwitch.review({
            selections: args.selections, ...(auth ? { auth: { ...auth, ...(app?.client_secret !== undefined ? { client_secret: app.client_secret } : {}),
              ...(args.oauth_app_issuer ? { saved_oauth_app: { issuer: args.oauth_app_issuer, id: args.oauth_app_id ?? 'default' } } : {}) } } : {}),
            ...(args.source_name !== undefined ? { source_name: args.source_name } : {}),
            ...(args.scopes !== undefined ? { scopes: args.scopes } : {}) });
          try { if (appInput && app) assertConnectionOAuthAppCurrent(appInput, app); }
          catch (error) { directSwitch.retire(review.auth); throw error; }
          return { action: 'review_direct_authentication', ...review };
        }
        if (args && typeof args.action === 'string' && args.action.startsWith('migration_')) {
          if (!migration) throw new RpcError('not_configured', 'Managed OAuth is unavailable.');
          return migration.handle(args as import('@recued/contracts').ManagedOAuthMigrationRequest);
        }
        if (args !== null && typeof args === 'object' && args.action === 'apply_authentication_switch') {
          const revision = ensureExpectedConnectionUpdatedAt('managedOAuth.apply_authentication_switch', args.expected_updated_at);
          if (revision === undefined) throw new RpcError('bad_request', 'The current connection revision is required.');
          const name = ensureName('managedOAuth.apply_authentication_switch', args.name);
          const existing = deps.store.get('api', name);
          if (!existing) throw new RpcError('not_found', 'The connection to switch no longer exists.');
          const base = String(parseStoredConfig(existing.config_json).base_url ?? '');
          const url = typeof args.verification_url === 'string' ? managedOAuthVerificationUrl(base, args.verification_url) : undefined;
          if (!url) throw new RpcError('bad_request', 'Enter a read-only access check URL within this connection’s saved vendor API.');
          if (!args.auth || !['managed_oauth', 'direct_oauth'].includes(args.auth.type)) throw new RpcError('bad_request', 'A reviewed OAuth authorization is required.');
          const result = await applyAuthenticationSwitch({ attempt_id: args.attempt_id, name, revision,
            auth: args.auth, url, impact_fingerprint: args.impact_fingerprint });
          return { action: 'apply_authentication_switch', ...result };
        }
        if (args !== null && typeof args === 'object' && args.action === 'save_reauthorization') {
          if (!isRecord(args.patch) || !isRecord(args.patch.auth) || args.patch.auth.type !== 'managed_oauth') {
            throw new RpcError('bad_request', 'A verified managed OAuth authorization is required.');
          }
          const revision = ensureExpectedConnectionUpdatedAt('managedOAuth.save_reauthorization', args.expected_updated_at);
          if (revision === undefined) throw new RpcError('bad_request', 'The current connection revision is required.');
          if (args.impact_fingerprint !== undefined) {
            const service = requireManagedOAuth(deps);
            if (!service.verifyImpact) throw new RpcError('not_configured', 'Account impact review is unavailable.');
            await service.verifyImpact(args.patch.auth as unknown as import('@recued/contracts').ManagedOAuthAuth, args.impact_fingerprint);
          }
          const name = ensureName('managedOAuth.save_reauthorization', args.name);
          const row = deps.store.get('api', name);
          if (!row) throw new RpcError('not_found', 'The saved connection no longer exists.');
          assertConnectionEditorIsCurrent('managedOAuth.save_reauthorization', revision, row);
          const receipt = typeof args.patch.auth.authorization_receipt === 'string' ? args.patch.auth.authorization_receipt : undefined;
          const history = deps.store.authenticationRepairHistory;
          if (receipt && history) history.begin('managed_reauthorization', receipt, { action: 'reauthorize',
            from: repairMethod(deps, await decodeAuthFromStorage(row.auth_ciphertext, row, deps.getEncryptionKey)),
            to: repairMethod(deps, args.patch.auth as unknown as import('@recued/contracts').ManagedOAuthAuth),
            targets: [{ kind: 'connection', name }, ...deps.authenticationRepairTargets?.(name) ?? []],
          }, deps.now?.() ?? Date.now());
          try {
            const saved = await handleConnectionUpdate(deps, {
              name, kind: 'api', patch: args.patch, expected_updated_at: revision,
            }, { allowManagedConsent: true, ...(receipt ? { repairReceipt: receipt } : {}) });
            return { action: 'save_reauthorization', connection: saved.connection };
          } catch (error) {
            if (receipt) history?.finish('managed_reauthorization', receipt, { status: 'failed', reason: error instanceof RpcError && error.code === 'conflict'
              ? 'changed' : error instanceof RpcError && error.code === 'locked' ? 'locked' : 'access_failed' }, deps.now?.() ?? Date.now());
            throw error;
          }
        }
        return requireManagedOAuth(deps).handle(args);
      },
      'collection.connection.list': async (args) =>
        handleConnectionList(deps, args as Parameters<typeof handleConnectionList>[1]),
      'collection.connection.suggestSetup': async (args) => {
        if (setupGuideInFlight) {
          throw new RpcError(
            'conflict',
            'Another setup guide is already being created. Wait for it to finish.',
            409,
            'collection.connection.suggestSetup',
          );
        }
        setupGuideInFlight = true;
        try {
          return await handleConnectionSuggestSetup(deps, args);
        } finally {
          setupGuideInFlight = false;
        }
      },
      'collection.connection.enroll': async (args) =>
        handleConnectionEnroll(
          deps,
          args as Parameters<typeof handleConnectionEnroll>[1],
        ),
      'collection.connection.update': async (args) =>
        handleConnectionUpdate(
          deps,
          args as Parameters<typeof handleConnectionUpdate>[1],
        ),
      'collection.connection.rotateCredentials': async (args) =>
        handleConnectionRotateCredentials(
          deps,
          args as Parameters<typeof handleConnectionRotateCredentials>[1],
        ),
      'collection.connection.credentialRotationStatus': async (args) =>
        handleConnectionCredentialRotationStatus(
          deps,
          args as Parameters<typeof handleConnectionCredentialRotationStatus>[1],
        ),
      'collection.connection.credentialRotationActivity': async (args) =>
        handleConnectionCredentialRotationActivity(
          deps,
          args as Parameters<typeof handleConnectionCredentialRotationActivity>[1],
        ),
      'collection.connection.acknowledgeCredentialRotationSafeStop': async (args) =>
        handleConnectionAcknowledgeCredentialRotationSafeStop(
          deps,
          args as Parameters<
            typeof handleConnectionAcknowledgeCredentialRotationSafeStop
          >[1],
        ),
      'collection.connection.delete': async (args) =>
        handleConnectionDelete(
          deps,
          args as Parameters<typeof handleConnectionDelete>[1],
        ),
      'collection.connection.previewPurge': async (args) =>
        handleConnectionPreviewPurge(
          deps,
          args as Parameters<typeof handleConnectionPreviewPurge>[1],
        ),
      'collection.connection.probe': async (args) =>
        handleConnectionProbe(
          deps,
          args as Parameters<typeof handleConnectionProbe>[1],
        ),
      'collection.connection.mcpPackPreview': async (args) =>
        handleMcpPackPreview(
          deps,
          args as Parameters<typeof handleMcpPackPreview>[1],
        ),
      'collection.connection.mcpPackCommit': async (args) =>
        handleMcpPackCommit(
          deps,
          args as Parameters<typeof handleMcpPackCommit>[1],
        ),
      'collection.connection.mcpPackStatus': async (args) =>
        handleMcpPackStatus(
          deps,
          args as Parameters<typeof handleMcpPackStatus>[1],
        ),
      'collection.connection.getMatchPatterns': async (args) =>
        handleConnectionGetMatchPatterns(
          deps,
          args as Parameters<typeof handleConnectionGetMatchPatterns>[1],
        ),
      'collection.connection.setMatchPatterns': async (args) =>
        handleConnectionSetMatchPatterns(
          deps,
          args as Parameters<typeof handleConnectionSetMatchPatterns>[1],
        ),
      'collection.connection.grantOperationGroup': async (args) =>
        handleConnectionGrantOperationGroup(
          deps,
          args as Parameters<typeof handleConnectionGrantOperationGroup>[1],
        ),
      'collection.connection.revokeOperationGroup': async (args) =>
        handleConnectionRevokeOperationGroup(
          deps,
          args as Parameters<typeof handleConnectionRevokeOperationGroup>[1],
        ),
      'collection.connection.listOperationGroups': async (args) =>
        handleConnectionListOperationGroups(
          deps,
          args as Parameters<typeof handleConnectionListOperationGroups>[1],
        ),
      'collection.connection.completeVendorOAuth': async (args) =>
        handleConnectionCompleteVendorOAuth(
          deps,
          args as Parameters<typeof handleConnectionCompleteVendorOAuth>[1],
        ),
      'collection.connection.startVendorOAuth': async (args) =>
        handleConnectionStartVendorOAuth(
          deps,
          args as Parameters<typeof handleConnectionStartVendorOAuth>[1],
        ),
      'collection.connection.takeVendorOAuthResult': async (args) =>
        handleConnectionTakeVendorOAuthResult(
          deps,
          args as Parameters<typeof handleConnectionTakeVendorOAuthResult>[1],
        ),
    },
  };
};
