import type { PackUpdateCaller } from '../settings/pack-update-caller.js';
import type { RecipeRegressionCaller } from '../kitchen/recipe-editor/recipe-regression-caller.js';
/** D-187 §6 follow-on — top-level Packs route.
 *
 *  Promotes the installed-packs surface out of Settings into its own
 *  `#packs` route (the drawer's `packs` seat graduates from a disabled
 *  "Soon" stub to a real link). Mirrors `connections/bootstrap-connections-route.ts`
 *  (D-174 P3): the panels still physically live under `settings/` — this route
 *  imports + composes them and supplies workspace chrome + caller forwarding.
 *
 *  Hosts one section + one overlay:
 *   - the packs browse → detail surface (`mountPacksSurface`, D-182): the unified
 *     list over the catalog ∪ installed roster → the `#packs/<slug>` detail
 *     (install / uninstall / grants). Sits directly under the route's "Packs"
 *     heading — no redundant subheading (it fronts the whole browse corpus, not
 *     just installed packs).
 *   - The install-time cli grant dialog (`mountCliGrantDialog`, D-182 §7.1) —
 *     idle until a pack install adds a local-binary tool, then pops a
 *     fail-closed reachability grant over the Packs section. `runInstallWithGrant`
 *     wraps the Packs install caller to fire it.
 *
 *  ── The retired "Local tools" section (2026-07-27) ────────────────────
 *  This route used to append a SECOND section: the roster-wide cli reachability
 *  grid (`mountLocalToolsPanel`, D-182 §7.2) — every installed cli tool × every
 *  contract. It was appended unconditionally, and the list↔detail toggle happens
 *  INSIDE the surface, so it also rendered under `#packs/<slug>` — where it read
 *  as that pack's local tools while actually showing the whole roster (an http
 *  pack like `adyen-management-accounts` ships no cli op, so nothing in it
 *  referred to the pack on screen). Both axes of the grant matrix already exist
 *  and are pack-honest, so the grid was a strictly wider duplicate:
 *    - `#packs/<slug>` → ACCESS (`pack-access-controls.ts`) — ONE pack's ops ×
 *      every contract, cli ops included (routed to `cli.reachability.set`).
 *    - `#contracts/<id>` (`contract-grants-panel.ts`) — ONE contract × every
 *      entry, cli ops included.
 *  ⚠ The four `cli.reachability.*` / contracts callers below did NOT go with it —
 *  three surviving consumers on the pack detail read them (ACCESS's cli toggles,
 *  ACCESS's contract rows, and the supervised-daemon "not installed" gate). Do
 *  NOT "disable local tools" by dropping them: that silently makes ACCESS's cli
 *  op toggles inert (`pack-access-controls.ts` returns early with no writer) and
 *  ungates daemon Start/Auto for a binary that isn't on PATH.
 */

import { PRIMITIVE_STYLES } from '@recued/ui-shared/primitives';

import {
  createHierarchicalHistory,
} from '../shell/hierarchical-navigation.js';
import {
  packAppLookupAddress,
  packAppViewAddress,
  packDetailAddress,
  packsListAddress,
} from './pack-app-navigation.js';

// Unified `#packs` surface (retires the [Installed | Discover] tab split): the
// browse list (discover panel over the catalog ∪ roster union) → the detail
// (the packs panel in detail-only mode). Both mount here.
import {
  PACKS_SURFACE_DETAIL_ATTR,
  PACKS_SURFACE_STYLES,
  mountPacksSurface,
  PACKS_SURFACE_MANAGE_ATTR,
  type PacksSurfaceMount,
} from './packs-surface.js';
// D-410 slice 10 — how many of the owner's own settings stand apart from Recued's proposals, first in the list.
import { PACKS_OWNER_SETTINGS_ATTR, createOwnerSettingsLine, type OwnerSettingsCountCaller } from './owner-settings-line.js';
import { mountPackDiscovery, type PackNeed } from '../discover/pack-discovery.js';
import { serializeChatAnswerAddress, serializeShellRoute, type ChatAnswerAddress } from '../shell/route.js';
import { DISCOVER_PANEL_STYLES } from '../discover/discover-panel.js';
// The Use tab's surface styles — inert until a recipe-owning pack's detail
// renders one.
import {
  PACK_APP_ATTR,
  PACK_APP_STYLES,
  type PackAppExecuteCaller,
  type PackAppRecordRefSearchCaller,
} from './pack-app-view.js';
import { PACK_REVIEW_MEDIA } from './pack-detail-styles.js';
// The result panel's OWN stylesheet — scoped to `RECIPE_RESULT_HOST_ATTR`, not
// to the recipes route, which is what lets a view's output render here at all.
import { RECIPE_RESULT_PANEL_STYLES } from '../recipes/recipe-result-panel.js';

import {
  PACKS_PANEL_STYLES,
  mountPacksPanel,
  type PacksInstallBySlugCaller,
  type PacksInstallPreviewCaller,
  type PacksUninstallPreviewCaller,
  type PacksInstallCaller,
  type PacksListCaller,
  type PacksPanelMount,
  type PacksResolveCaller,
  type PacksUninstallCaller,
} from '../settings/packs-panel.js';
import type {
  SupervisionListCaller,
  SupervisionReachabilityCaller,
  SupervisionSetCaller,
} from '../settings/supervision-controls.js';
// Connections readiness — pack-row scope-coverage block + its scoped styles.
import {
  CONNECTIONS_READINESS_STYLES,
  type ConnectionsReadinessListCaller,
} from '../settings/connections-readiness-controls.js';
// R3 — the by-PACK Access panel's scoped styles (the panel itself mounts
// inside the packs panel's detail ACCESS section).
import { PACK_ACCESS_STYLES } from '../settings/pack-access-controls.js';
import {
  PACK_CONNECTIONS_STYLES,
  type PackConnectionsCallers,
} from '../settings/pack-connections-controls.js';
import {
  PACK_PROGRAMS_STYLES,
  type PackProgramsCallers,
} from '../settings/pack-programs-controls.js';
import {
  OWNER_OPERATION_STYLES,
  type OwnerOperationDeleteCaller,
  type OwnerOperationInventoryCaller,
  type OwnerOperationListCaller,
  type OwnerOperationProofsCaller,
  type OwnerOperationProveCaller,
  type OwnerOperationUpsertCaller,
} from '../settings/owner-operation-controls.js';
import type { OwnerChecksRpc } from '../settings/owner-check-controls.js';
// R3 — the contract-grant callers the Access panel needs, including the cli
// reachability list/set pair (the SAME `cli.reachability.*` rpcs the retired
// roster-wide grid used) and the contracts list, which has a dedicated option
// because the fallback copy is gated on a DIFFERENT feature flag.
import type {
  GrantCatalogOperationsCaller,
  GrantCliReachabilityListCaller,
  GrantCliReachabilitySetCaller,
  GrantContractsCaller,
  GrantReadCaller,
  GrantWriteCaller,
} from '../contracts/contract-grants-panel.js';
// D-182 §7.1 (inc 5b.2) — the {Access × Scope} install grant picker renders
// inside the Packs install dialog for a connection-backed pack; its styles join
// the route bundle (scoped under `[data-recued-install-grant-picker]`, inert
// until the picker renders).
import { INSTALL_GRANT_PICKER_STYLES } from '../settings/install-grant-picker.js';
import { INSTALL_CONNECT_PICKER_STYLES } from '../settings/install-connect-picker.js';
// D-182 §7.1 (increment 5) — the install-time cli grant dialog. Wraps the
// Packs section's install caller so a pack that adds a local-binary (cli) tool
// surfaces a fail-closed grant dialog after install (install → dialog → confirm).
import {
  CLI_GRANT_DIALOG_STYLES,
  mountCliGrantDialog,
  type CliGrantDialogMount,
} from '../settings/cli-grant-dialog.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { createReconnectWorklistPanel, RECONNECT_WORKLIST_STYLES, type PackReconnectCaller } from '../settings/reconnect-worklist-panel.js';
import type { PackReconnectGroup } from '@recued/contracts';
import type { ReconnectWorklistReturn } from '../settings/reconnect-worklist-continuity.js';

export const PACKS_ROUTE_STYLES_MARKER = 'data-recued-packs-route-styles';
export const PACKS_ROUTE_HOST_ATTR = 'data-recued-packs-route';
export const PACKS_ROUTE_HEADING_ATTR = 'data-recued-packs-route-heading';
/** D-321 C4 / S8 — the per-pack "Needs attention", and each pack in it. */
export const PACKS_ROUTE_NEEDS_ATTR = 'data-recued-packs-needs';
export const PACKS_ROUTE_NEEDS_PACK_ATTR = 'data-recued-packs-needs-pack';
export const PACKS_ROUTE_PACKS_SECTION_ATTR =
  'data-recued-packs-route-packs';
export const PACKS_ROUTE_UNAVAILABLE_ATTR =
  'data-recued-packs-route-unavailable';

const useWorkspace = `[${PACKS_ROUTE_PACKS_SECTION_ATTR}]:has([${PACKS_SURFACE_DETAIL_ATTR}]:not([hidden]) [${PACK_APP_ATTR}])`;
const collapsedWorklists = `${useWorkspace}:has(> [${PACKS_ROUTE_NEEDS_ATTR}] > details:not([open])):has(> .packs-route-sign-ins > details:not([open]))`;

const PACKS_ROUTE_CHROME_STYLES = `
[${PACKS_ROUTE_HOST_ATTR}] {
  /* Inherit the shell's light/dark tokens instead of hard-pinning light
     values, which would leave inner --surface-sunk elements dark-on-dark
     in dark mode (mirrors the connections route's visual-UX fix). */
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: var(--wc-content-max, 1080px);
  margin: 0 auto;
  padding: clamp(18px, 3vw, 30px);
  color: var(--fg);
}
[${PACKS_ROUTE_HOST_ATTR}] > * { min-width: 0; max-width: 100%; }
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-header {
  display: grid;
  min-width: 0;
  max-width: 100%;
  gap: 6px;
  margin-bottom: 22px;
}
[${PACKS_ROUTE_HOST_ATTR}]:has([${PACKS_SURFACE_DETAIL_ATTR}]:not([hidden]) [data-pack-use-heading]) .packs-route-header {
  position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
}
${useWorkspace}.packs-route-section { margin-block-start: 0; gap: 8px; }
${useWorkspace} > [${PACKS_ROUTE_NEEDS_ATTR}]:empty { display: none; }
${useWorkspace} .packs-panel:has([data-pack-use-heading]) { gap: 8px; }
${useWorkspace} .packs-panel > [data-pack-use-heading] {
  display: block; padding: 0; border: none; background: transparent;
}
${useWorkspace} .packs-panel > [data-pack-use-heading] .packs-detail-name { margin: 0; font-size: 21px; }
${useWorkspace} .packs-panel > [data-recued-packs-detail-section="needs"]:has(> [data-pack-ready]:only-child) {
  padding: 0 12px;
}
${useWorkspace} [data-pack-ready] > summary { align-content: center; font-size: 13px; cursor: pointer; }
${useWorkspace} [data-pack-ready][open] { padding-bottom: 12px; }
[data-packs-catalogue] .packs-route-header {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px 12px; margin-block-end: 12px;
}
[data-packs-catalogue] .packs-route-section { margin-block-start: 0; }
.packs-catalogue-attention {
  display: grid; gap: 8px; min-width: 0;
}
.packs-catalogue-attention:not(:has(> :not(:empty))),
.packs-catalogue-attention > [${PACKS_ROUTE_NEEDS_ATTR}]:empty { display: none; }
.packs-catalogue-attention > * { min-width: 0; }
.packs-catalogue-attention .reconnect-worklist-disclosure { margin: 0; }
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-title {
  margin: 0;
  overflow-wrap: anywhere;
}
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-subtitle {
  min-width: 0;
  max-width: min(660px, 100%);
  margin: 0;
  color: var(--fg-muted);
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-section {
  display: grid;
  min-width: 0;
  max-width: 100%;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  margin: 18px 0;
}
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-section > * {
  min-width: 0;
  max-width: 100%;
}
[${PACKS_ROUTE_HOST_ATTR}] .packs-route-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
[${PACKS_ROUTE_UNAVAILABLE_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--surface-subtle);
  color: var(--muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
/* D-410 slice 10 — how many of the owner's own settings stand apart from Recued's proposals, first in the list. */
[${PACKS_OWNER_SETTINGS_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--surface-subtle);
  color: var(--fg);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
/* D-321 C4 / S8 — the per-pack "Needs attention". */
[${PACKS_ROUTE_NEEDS_ATTR}] .packs-needs-list {
  display: grid; gap: 6px; margin: 0; padding: 10px 14px 12px 34px; font-size: 13px;
}
[${PACKS_ROUTE_NEEDS_ATTR}] .packs-needs-list li { overflow-wrap: anywhere; }
[${PACKS_ROUTE_NEEDS_ATTR}] .packs-needs-state { color: var(--fg-muted); }
@media ${PACK_REVIEW_MEDIA} {
  ${useWorkspace} > [${PACKS_ROUTE_NEEDS_ATTR}]:empty { display: none; }
  ${collapsedWorklists} {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
  ${collapsedWorklists} > :not([${PACKS_ROUTE_NEEDS_ATTR}], .packs-route-sign-ins) {
    grid-column: 1 / -1;
  }
  ${collapsedWorklists} > :is([${PACKS_ROUTE_NEEDS_ATTR}], .packs-route-sign-ins) > details {
    margin-block-end: 0;
  }
}
@media (max-width: 720px) {
  [${PACKS_ROUTE_HOST_ATTR}] {
    padding: 18px 14px 28px;
  }
}
`;

export const PACKS_ROUTE_STYLES = [
  RECONNECT_WORKLIST_STYLES,
  PRIMITIVE_STYLES,
  PACKS_PANEL_STYLES,
  INSTALL_GRANT_PICKER_STYLES,
  INSTALL_CONNECT_PICKER_STYLES,
  CLI_GRANT_DIALOG_STYLES,
  CONNECTIONS_READINESS_STYLES,
  PACK_ACCESS_STYLES,
  PACK_CONNECTIONS_STYLES,
  PACK_PROGRAMS_STYLES,
  OWNER_OPERATION_STYLES,
  // The unified surface (list↔detail toggle) + its browse-list panel styles.
  PACKS_SURFACE_STYLES,
  DISCOVER_PANEL_STYLES,
  PACK_APP_STYLES,
  // D-404 slice B2 — the way back to the chat answer whose install offer opened the page.
  '.packs-back-to-chat { display: inline-block; margin: 0 0 8px; font-size: 13px; font-weight: 600; text-decoration: none; } .packs-back-to-chat:hover, .packs-back-to-chat:focus-visible { text-decoration: underline; }',
  RECIPE_RESULT_PANEL_STYLES,
  PACKS_ROUTE_CHROME_STYLES,
].join('\n');

export interface BootstrapPacksRouteOptions {
  authenticationAccessCaller?: import('../settings/managed-oauth-panel.js').ManagedOAuthCaller;
  authenticationRepairsCaller?: import('@recued/contracts').AuthenticationRepairCaller;
  reconnectWorklistCaller?: PackReconnectCaller;
  onWorklistReconnect?(group: PackReconnectGroup): void;
  initialWorklistReturn?: ReconnectWorklistReturn;
  root: HTMLElement;
  document?: Document;
  packsListCaller?: PacksListCaller;
  /** D-259 — `packs.unrunnable` caller. Optional: a host that does not wire it
   *  simply shows no "Needs update" badge. */
  packsUnrunnableCaller?: () => Promise<{ findings: ReadonlyArray<{ slug: string }> }>;
  packsInstallCaller?: PacksInstallCaller;
  packsUninstallCaller?: PacksUninstallCaller;
  /** Add-a-pack (2026-07-01) — resolve (server rpc) + install-by-slug callers for
   *  the "Add a pack" section. Both forwarded into `mountPacksPanel`; the section
   *  renders only when BOTH are present. */
  packsResolveCaller?: PacksResolveCaller;
  /** D-333 — open the pack builder on changes to a pack made in Kitchen. */
  editPackInKitchen?: (packSlug: string) => Promise<void>;
  /** D-333 — open the pack builder on a copy of another author's pack. */
  copyPackInKitchen?: (manifest: import('@recued/contracts').BulkPackManifest) => Promise<void>;
  packsInstallBySlugCaller?: PacksInstallBySlugCaller;
  /** D-247 D15 — `packs.install_preview`, feeding the install dialog's recipe
   *  disclosure + the grant picker's per-recipe tier. Optional: absent ⇒ the
   *  dialog renders its pre-D-247 surface. */
  packsInstallPreviewCaller?: PacksInstallPreviewCaller;
  packUpdateCaller?: PackUpdateCaller;
  packRemovalCaller?: import('../settings/pack-removal-caller.js').PackRemovalCaller;
  packRepairCaller?: import('../settings/pack-repair-caller.js').PackRepairCaller;
  packUpdateRegressionCaller?: RecipeRegressionCaller;
  onPermissionRepair?: import('../settings/packs-panel.js').MountPacksPanelOptions['onPermissionRepair'];
  initialPermissionRepairReturn?: import('../settings/pack-permission-repair.js').PackPermissionRepair;
  /** D-304 — `packs.uninstall_preview`, feeding the Delete confirmation's "also
   *  removes …". Optional: absent ⇒ no line. */
  packsUninstallPreviewCaller?: PacksUninstallPreviewCaller;
  // ── The `cli.reachability.*` trio + its contracts list ──────────────
  // Named for the local-tools CONCEPT (cli binaries), not the retired
  // roster-wide section: each one is read by a surviving pack-detail consumer.
  /** `cli.reachability.universe` — the supervised-daemon rows' binary-on-PATH
   *  gate ("not installed" ⇒ Start/Auto disabled). */
  localToolsUniverseCaller?: SupervisionReachabilityCaller;
  /** `cli.reachability.list` — the effective state of the ACCESS panel's cli op
   *  toggles (fail-closed allowlist, not `contract_grant`). */
  localToolsListCaller?: GrantCliReachabilityListCaller;
  /** `cli.reachability.set` — the ACCESS panel's cli op writes. Absent ⇒ those
   *  toggles render inert, so do not drop this to "turn off local tools". */
  localToolsSetCaller?: GrantCliReachabilitySetCaller;
  /** `collection.contract.listContracts` — fallback source for the ACCESS
   *  panel's contract rows (see {@link accessContractsCaller}). */
  localToolsContractsCaller?: GrantContractsCaller;
  /** Supervision feature (Slice 4) — `supervision.{list,set}` callers for the
   *  pack-detail daemon controls. Both forwarded into `mountPacksPanel`. */
  supervisionListCaller?: SupervisionListCaller;
  supervisionSetCaller?: SupervisionSetCaller;
  /** `collection.connection.list` caller — lights up the per-pack connection
   *  scope-readiness block. Forwarded into `mountPacksPanel`. */
  connectionsListCaller?: ConnectionsReadinessListCaller;
  // ── R3 — by-PACK Access panel callers. Together with the local-tools trio
  // (contracts list + cli list/set, reused — structurally identical rpcs),
  // these light up the detail's ACCESS section. ──
  /** `contract.grant.read` — iterated per contract row by the Access panel. */
  contractGrantReadCaller?: GrantReadCaller;
  /** `contract.grant.write` — the Access panel's connection-op toggles. */
  contractGrantWriteCaller?: GrantWriteCaller;
  /** `collection.contract.listCatalogOperations` — the shared op universe. */
  catalogOperationsCaller?: GrantCatalogOperationsCaller;
  /** D-211 actorless owner operation-default replacements. */
  ownerOperationInventoryCaller?: OwnerOperationInventoryCaller;
  ownerOperationListCaller?: OwnerOperationListCaller;
  ownerOperationUpsertCaller?: OwnerOperationUpsertCaller;
  ownerOperationDeleteCaller?: OwnerOperationDeleteCaller;
  /** D-410 slice 9, part 3 — an op's checks: tested against one record, and the proofs kept. */
  ownerOperationProveCaller?: OwnerOperationProveCaller;
  ownerOperationProofsCaller?: OwnerOperationProofsCaller;
  /** D-410 ruling 16, part 4 — the owner's own checks on an op. */
  ownerChecksRpc?: OwnerChecksRpc;
  /** D-410 slice 10 — `collection.operation.countOwnerSettings`: how many of the owner's own settings stand apart from
   *  Recued's proposals, said first in the list. */
  ownerSettingsCountCaller?: OwnerSettingsCountCaller;
  /** `collection.contract.listContracts` — the Access panel's contract rows.
   *  Dedicated (rather than only riding {@link localToolsContractsCaller})
   *  because the local-tools copy gates on a DIFFERENT feature flag — a host
   *  with contracts enabled but local-tools disabled must still get the
   *  Access panel. Falls back to the local-tools caller when absent. */
  accessContractsCaller?: GrantContractsCaller;
  /** D-320 — `packs.connections.*`, the Access tab's Connections block. */
  packConnectionsCallers?: PackConnectionsCallers;
  /** D-321 — `packs.tool_status` and the owner's Refuse / Warn writes: the
   *  pack list's program badge and the DETAIL tab's Programs block. */
  packProgramsCallers?: PackProgramsCallers;
  /** D-196 R6 — Seller tiers for the expanded install audience checklist. */
  sellerOverviewCaller?: () => Promise<import('@recued/contracts').SellerOverview>;
  // ── The Use tab (pack as an app) ──────────────────────────────────
  /** `recipes.list` — the pack's own recipe bodies, which the view / operation
   *  split is derived from. Absent ⇒ no pack gets a Use tab. */
  recipesListCaller?: () => Promise<{
    recipes: ReadonlyArray<import('@recued/contracts').ServerRecipeListEntry>;
  }>;
  /** `execute` — runs a view. Same caller the recipes route uses. */
  recipeExecuteCaller?: PackAppExecuteCaller;
  /** D-321 W1 — the dishes Use's "Runs on its own" reads and makes: the same
   *  `dishes.*` rpcs Automation calls. */
  automationDishesCallers?: import('./pack-app-view.js').PackAppAutomationDishes;
  /** `data.file.read` — authenticated owner file read for the Use tab's file
   *  cards. The SAME caller the recipes route uses, so a file opens on
   *  identical terms wherever it is rendered. */
  fileReadCaller?: (args: { record_id: string }) => Promise<
    import('../recipes/recipe-result-panel.js').ResultFileReadResult
  >;
  /** Pack-owned Records inventory for ref-valued editable result cells. */
  recordRefSearchCaller?: PackAppRecordRefSearchCaller;
  /** Opens the shared Run | Schedule modal for a pack operation. Owned HERE
   *  rather than in the panel so one-modal-at-a-time holds for the route. */
  openMonthlyRetainers?: (trigger: HTMLElement) => void;
  expenseClaims?: import('./expense-claims.js').ExpenseClaimsCaller;
  unbilledHours?: import('./unbilled-hours.js').UnbilledHoursCaller;
  openRunModal?: (
    entry: import('@recued/contracts').ServerRecipeListEntry,
    /** `later` rides a result that arrives after the modal closed — a held run
     *  the owner has since approved — naming the result it replaces. */
    onRan?: (
      result: import('@recued/contracts').ServerExecuteResponse,
      later?: import('../held-run-follow.js').LaterRunResult,
    ) => void,
    /** A row action's `config` / `context`, so "Open" on a row opens the target
     *  recipe already filled with that row's id. */
    prefill?: Pick<import('@recued/contracts').RecipeOutputAction, 'config' | 'context' | 'submit_label'>
      & { unbilled?: import('./unbilled-hours.js').UnbilledSelection },
  ) => void;
  /** R22 list→detail — the `#packs/<slug>` deep-link segment. Opens that pack's
   *  DETAIL view on mount; the panel keeps the hierarchical address aligned as
   *  the pack and its runtime-generated read view change. */
  initialPackSlug?: string;
  /** D-404 slice B2 (D-323's P6) — the chat answer whose install offer opened this pack's page: the
   *  page offers "Back to chat", where the offer then says the pack is installed and offers Ask again. */
  returnToChat?: ChatAnswerAddress;
  /** Runtime-generated read view selected by
   * `#packs/<slug>/use/<recipe-id>`. Ignored without `initialPackSlug`. */
  /** D-282 slice C — the drawer pins, and the writer. Forwarded straight to
   *  the panel; this route owns no pin state of its own. */
  pinnedApps?: () => readonly string[];
  onTogglePin?: (packSlug: string, pinned: boolean) => void;
  initialPackViewId?: string;
  /** D-282 B5 — the fourth segment of `#packs/<slug>/use/<lookup>/<target>`.
   *  Meaningless without `initialPackViewId`, which the parser also enforces. */
  initialPackViewTarget?: string;
  /** Called after a successful in-page history write. The shell uses it to keep
   *  its cached address aligned because pushState/replaceState emit no
   *  hashchange. */
  onHashSync?: (hash: string) => void;
  subscribe?: BroadcastSubscriber['on'];
}

export interface PacksRoute {
  getRunPageContext(): import('../shell/run-page-context.js').RunPageContext | null;
  packsPanel(): PacksPanelMount | null;
  cliGrantDialog(): CliGrantDialogMount | null;
  whenLoaded(): Promise<void>;
  hasInFlightWork(): boolean;
  inFlightWorkPrompt(): string | null;
  hasUnsavedChanges(): boolean;
  unsavedChangesPrompt(): string | null;
  getRecoveryContextFreshness(): 'current' | 'unavailable';
  /** Re-read the roster while preserving only the broad Packs landing. */
  retryRecoveryContext?(): Promise<void>;
  dispose(): void;
}

const appendUnavailable = (
  doc: Document,
  host: HTMLElement,
  text: string,
): void => {
  const unavailable = doc.createElement('div');
  unavailable.setAttribute(PACKS_ROUTE_UNAVAILABLE_ATTR, '');
  unavailable.textContent = text;
  host.appendChild(unavailable);
};

/** Add-a-pack — `resolvePackInput` lives in its own module, so `packs-surface.ts`
 *  can use it without importing this route (a cycle: this route reads the
 *  surface's styles while it loads). Re-exported for the callers that import it
 *  from here. */
export { resolvePackInput } from './resolve-pack-input.js';

/** What the open Use tab looks like to the refresh decision. */
export interface OpenPackViewState {
  selected_slug: string | null;
  /** Publisher of the open pack, when the roster knows it. */
  publisher: string | null;
  /** The Use tab holds editable rows the owner has not saved. */
  unsaved: boolean;
  /** A pack mutation or result lifecycle still owns the detail. */
  in_flight: boolean;
}

/** D-282 B4 — should a `records` broadcast redraw the open pack view?
 *
 *  ⛔ NEVER OVER WORK IN PROGRESS. A refresh RE-RUNS the view recipe and replaces the
 *  rendered result, so refreshing while the owner has a half-typed grid open would
 *  discard it — data loss caused by somebody ELSE'S write, which is worse than a
 *  stale page. `anyTableEditDirty` is what `hasUnsavedChanges()` already answers.
 *
 *  ⛔ AND SLUG ALONE IS NOT IDENTITY. Two publishers may ship the same slug, so a
 *  write to one would redraw a view of the other's data. The publisher is compared
 *  whenever the roster knows it; when it does not, the slug match stands rather than
 *  refusing — a missing roster entry is not evidence of a different pack.
 *
 *  ⚠ PACK-LEVEL, NOT ENTITY-LEVEL, and deliberately. A view may join several
 *  entities, and nothing on the event says which entities a given recipe reads — so
 *  filtering finer would silently skip refreshes that were due. */
export const shouldRefreshOpenPackView = (
  event: { publisher: string; pack_slug: string },
  state: OpenPackViewState | null,
): boolean => {
  if (state === null) return false;
  if (state.selected_slug === null || state.selected_slug !== event.pack_slug) return false;
  if (state.publisher !== null && state.publisher !== event.publisher) return false;
  return !state.unsaved && !state.in_flight;
};

export const bootstrapPacksRoute = (
  opts: BootstrapPacksRouteOptions,
): PacksRoute => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapPacksRoute: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (doc.head.querySelector(`style[${PACKS_ROUTE_STYLES_MARKER}]`) === null) {
    const style = doc.createElement('style');
    style.setAttribute(PACKS_ROUTE_STYLES_MARKER, '');
    style.textContent = PACKS_ROUTE_STYLES;
    doc.head.appendChild(style);
  }

  const routeRoot = doc.createElement('div');
  routeRoot.setAttribute(PACKS_ROUTE_HOST_ATTR, '');
  if (opts.returnToChat !== undefined && opts.initialPackSlug !== undefined) {
    const back = doc.createElement('a');
    back.className = 'packs-back-to-chat';
    back.setAttribute('data-packs-back-to-chat', '');
    back.href = serializeChatAnswerAddress(opts.returnToChat);
    back.textContent = 'Back to chat';
    routeRoot.appendChild(back);
  }

  const header = doc.createElement('header');
  header.className = 'packs-route-header';
  const heading = doc.createElement('h1');
  heading.className = 'packs-route-title';
  heading.setAttribute(PACKS_ROUTE_HEADING_ATTR, '');
  heading.textContent = 'Packs';
  header.appendChild(heading);
  const subtitle = doc.createElement('p');
  subtitle.className = 'packs-route-subtitle';
  subtitle.textContent =
    'Install capabilities, review their access, and keep local tools ready.';
  header.appendChild(subtitle);
  const headerActions = doc.createElement('div');
  header.appendChild(headerActions);
  routeRoot.appendChild(header);

  // ── The install-time cli grant dialog ────────────────────────────────
  // Mounted (on the route root, floats over the Packs section) only when
  // installs can happen AND the cli.reachability universe + set callers are
  // wired — the dialog reads the universe to diff new tools and writes the
  // owner's reachability cells. Idle until an install adds a cli tool; mounting
  // just registers the overlay controller.
  let cliGrantDialog: CliGrantDialogMount | null = null;
  if (
    opts.packsInstallCaller !== undefined
    && opts.localToolsUniverseCaller !== undefined
    && opts.localToolsSetCaller !== undefined
  ) {
    const programs = opts.packProgramsCallers;
    cliGrantDialog = mountCliGrantDialog({
      host: routeRoot,
      document: doc,
      runUniverse: opts.localToolsUniverseCaller,
      runSet: opts.localToolsSetCaller,
      // D-321 — each new tool shows whether its program is installed.
      ...(programs !== undefined ? { runToolStatus: () => programs.status({}) } : {}),
    });
  }

  // The install caller the Packs panel actually runs: when the cli grant dialog
  // is wired, snapshot the cli universe alongside the install, run it, then (on
  // success) pop the dialog for any cli tool the install added. The snapshot is
  // kicked off CONCURRENTLY (not awaited before the install) so a hung/slow
  // universe read can never stall the install itself nor delay the caller's
  // return — the dialog just won't open. Fired via `.then` after success, so the
  // Packs panel closes + refreshes immediately and the overlay floats
  // independently. `snapshot()` swallows its own errors (resolves null), so
  // `beforeP` never rejects. When the dialog isn't wired, the raw caller passes
  // through. `const` locals (not the `opts.*` properties) so the narrowing
  // carries into the closure.
  const rawInstallCaller = opts.packsInstallCaller;
  const grantDialog = cliGrantDialog;
  const runInstallWithGrant: PacksInstallCaller | undefined =
    rawInstallCaller !== undefined && grantDialog !== null
      ? async (args) => {
          const beforeP = grantDialog.snapshot();
          const res = await rawInstallCaller(args);
          if (res.result.ok) {
            void beforeP.then((before) => {
              if (before !== null) void grantDialog.openForNewTools(before);
            });
          }
          return res;
        }
      : opts.packsInstallCaller;

  // Add-a-pack (2026-07-01) — the same cli-grant-after-install wrap for the
  // install-BY-SLUG path, so a marketplace pack that adds a local-binary tool
  // pops the reachability grant dialog exactly like a bundled install does.
  const rawInstallBySlugCaller = opts.packsInstallBySlugCaller;
  const runInstallBySlugWithGrant: PacksInstallBySlugCaller | undefined =
    rawInstallBySlugCaller !== undefined && grantDialog !== null
      ? async (args) => {
          const beforeP = grantDialog.snapshot();
          const res = await rawInstallBySlugCaller(args);
          if (res.result.ok) {
            void beforeP.then((before) => {
              if (before !== null) void grantDialog.openForNewTools(before);
            });
          }
          return res;
        }
      : opts.packsInstallBySlugCaller;

  // ── Packs section (browse → detail) ──────────────────────────────────
  // No subheading — the route's "Packs" heading sits directly above, and this
  // now fronts the whole browse corpus (catalog ∪ installed roster), so an
  // "Installed packs" title would read both redundant AND inaccurate.
  const packsSection = doc.createElement('section');
  packsSection.className = 'packs-route-section';
  packsSection.setAttribute(PACKS_ROUTE_PACKS_SECTION_ATTR, '');

  let packs: PacksPanelMount | null = null;
  let packsSurface: PacksSurfaceMount | null = null;
  // D-321 C4 / S8 — each installed pack that needs the owner, one line each, as
  // its list badges say it: needs update, a program that stops its actions, a
  // connection missing or turned down. Share the catalogue's attention area
  // with sign-in problems and keep the worklists above a selected pack.
  const packsHost = doc.createElement('div');
  const listAlerts = doc.createElement('div');
  listAlerts.className = 'packs-catalogue-attention';
  const managementContent = doc.createElement('div');
  managementContent.className = 'packs-catalogue-health';
  const needsHost = doc.createElement('div');
  needsHost.setAttribute(PACKS_ROUTE_NEEDS_ATTR, '');
  const signInsHost = doc.createElement('div');
  signInsHost.className = 'packs-route-sign-ins';
  let showingCatalogue = false;
  let authenticationNeedsReview = opts.initialWorklistReturn !== undefined;
  let needsOpen = false;
  /** D-321 W2 — the latest needs, for a pack page's "Packs it uses". */
  let latestNeeds: readonly PackNeed[] = [];
  const renderPackNeeds = (needs: readonly PackNeed[]): void => {
    latestNeeds = needs;
    packs?.packNeedsChanged();
    const shown = needsHost.querySelector?.('details');
    if (shown !== null && shown !== undefined) needsOpen = (shown as HTMLDetailsElement).open;
    while (needsHost.firstChild) needsHost.removeChild(needsHost.firstChild);
    if (needs.length === 0) return;
    const details = doc.createElement('details');
    // The sign-in worklist's look, in its "attention" state: one kind of summary.
    details.className = 'packs-needs reconnect-worklist-disclosure';
    details.setAttribute('data-worklist-state', 'attention');
    details.open = needsOpen;
    const summary = doc.createElement('summary');
    summary.textContent = `Needs attention (${needs.length})`;
    details.appendChild(summary);
    const list = doc.createElement('ul');
    list.className = 'packs-needs-list';
    for (const need of needs) {
      const item = doc.createElement('li');
      item.setAttribute(PACKS_ROUTE_NEEDS_PACK_ATTR, need.slug);
      const link = doc.createElement('a');
      link.className = 'rx-link';
      link.setAttribute('href', serializeShellRoute('packs', need.slug));
      link.textContent = need.name;
      item.appendChild(link);
      const state = doc.createElement('span');
      state.className = 'packs-needs-state';
      state.textContent = ` — ${need.labels.join(' · ')}`;
      item.appendChild(state);
      list.appendChild(item);
    }
    details.appendChild(list);
    needsHost.appendChild(details);
  };
  const worklist = opts.reconnectWorklistCaller || opts.authenticationRepairsCaller ? createReconnectWorklistPanel({ document: doc,
    attentionLabel: 'Sign-ins and permissions',
    onAttentionChange: (needsAttention) => {
      authenticationNeedsReview = needsAttention;
      placeWorklists();
    },
    ...(opts.reconnectWorklistCaller ? { call: opts.reconnectWorklistCaller } : {}),
    ...(opts.authenticationRepairsCaller ? { repairs: opts.authenticationRepairsCaller } : {}),
    ...(opts.authenticationAccessCaller ? { verify: opts.authenticationAccessCaller } : {}),
    ...(opts.onWorklistReconnect ? { onReconnect: opts.onWorklistReconnect } : {}),
    ...(opts.initialWorklistReturn ? { returned: opts.initialWorklistReturn } : {}) }) : null;
  function placeWorklists(): void {
    const place = (host: HTMLElement, parent: HTMLElement): void => {
      if (host.parentElement === parent) return;
      const focused = doc!.activeElement as HTMLElement | null;
      const ownedFocus = focused !== null && host.contains(focused);
      if (parent === managementContent && host.parentElement === listAlerts
        && host.querySelector<HTMLDetailsElement>('details')?.open) {
        const manage = headerActions.querySelector<HTMLButtonElement>(`[${PACKS_SURFACE_MANAGE_ATTR}]`);
        if (manage?.getAttribute('aria-expanded') === 'false') manage.click();
      }
      parent.insertBefore(host, parent === packsSection && packsHost.parentElement === parent ? packsHost : null);
      if (ownedFocus) focused?.focus({ preventScroll: true });
    };
    place(needsHost, showingCatalogue ? listAlerts : packsSection);
    if (worklist) place(signInsHost, showingCatalogue
      ? authenticationNeedsReview ? listAlerts : managementContent
      : packsSection);
  }
  const worklistUnsubs = opts.subscribe && worklist ? [
    opts.subscribe('pack_installed', () => { void worklist.refresh(); }),
    opts.subscribe('pack_uninstalled', () => { void worklist.refresh(); }),
  ] : [];
  // D-410 slice 10 — how many of the owner's own settings stand apart from Recued's proposals: first in the list, where
  // the owner sets them, read again each time the list shows once more, and when a pack is installed, updated or
  // removed (an update can set a lift or a check aside; a removed pack's settings count nothing).
  const ownerSettings = opts.ownerSettingsCountCaller !== undefined && opts.packsListCaller !== undefined
    ? createOwnerSettingsLine(doc, opts.ownerSettingsCountCaller) : null;
  const ownerSettingsUnsubs = opts.subscribe && ownerSettings ? [
    opts.subscribe('pack_installed', () => { void ownerSettings.refresh(); }),
    opts.subscribe('pack_uninstalled', () => { void ownerSettings.refresh(); }),
  ] : [];
  if (opts.packsListCaller !== undefined) {
    const packsListCaller = opts.packsListCaller;
    packsSection.appendChild(packsHost);
    const initialPackAddress = opts.initialPackSlug === undefined
      ? packsListAddress()
      : opts.initialPackViewId === undefined
        ? packDetailAddress(opts.initialPackSlug)
        : opts.initialPackViewTarget === undefined
          ? packAppViewAddress(opts.initialPackSlug, opts.initialPackViewId)
          : packAppLookupAddress(
            opts.initialPackSlug,
            opts.initialPackViewId,
            opts.initialPackViewTarget,
          );
    /** The shared writer is seeded from the mounted deep link, so hydrating a
     * pack never adds a duplicate entry. Opening from the list pushes; changing
     * or closing the selection replaces and never remounts this live surface. */
    const packHistory = createHierarchicalHistory({
      initial: initialPackAddress,
      history: doc.defaultView?.history,
      onCommit: (address) => opts.onHashSync?.(address.hash),
    });
    const syncPacksHash = (slug: string | null): void => {
      packHistory.navigate(slug === null ? packsListAddress() : packDetailAddress(slug));
    };
    const syncPackView = (
      packSlug: string,
      viewId: string | null,
      intent: 'auto' | 'replace',
      target?: string | null,
    ): void => {
      packHistory.navigate(
        viewId === null
          ? packDetailAddress(packSlug)
          : target === undefined || target === null || target.trim().length === 0
            // D-282 B5 — a lookup's address carries the record it is showing.
            // The view address is what a detail returns to when it closes.
            ? packAppViewAddress(packSlug, viewId)
            : packAppLookupAddress(packSlug, viewId, target),
        { intent },
      );
    };
    // Unified surface: the browse list (discover, union corpus) → the detail
    // (packs panel, detail-only). A row opens the detail; the detail's install /
    // uninstall / grants live in the panel; the two children stay mounted across
    // the toggle so browse state survives.
    packsSurface = mountPacksSurface({
      root: packsHost,
      document: doc,
      // The shell main owns route scrolling; list/detail are nested below it.
      // Name it explicitly so a deep browse position can survive the detail.
      scrollRoot: opts.root,
      mountList: (host, onSelect, onPreview) =>
        mountPackDiscovery({
          host,
          document: doc,
          onSelect,
          onPreview,
          listInstalled: packsListCaller,
          ...(opts.packsUnrunnableCaller !== undefined
            ? { listUnrunnable: opts.packsUnrunnableCaller }
            : {}),
          ...(opts.packProgramsCallers !== undefined
            ? { listToolStatus: () => opts.packProgramsCallers!.status({}) }
            : {}),
          // D-321 — a connection pack's badge, from the connection list the
          // readiness block reads too.
          ...(opts.connectionsListCaller !== undefined
            ? { listConnections: opts.connectionsListCaller }
            : {}),
          // D-321 P4 — each pack's own list, for the badges.
          ...(opts.packConnectionsCallers?.signins !== undefined
            ? { listSignIns: opts.packConnectionsCallers.signins }
            : {}),
          ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
          onNeedsChange: renderPackNeeds,
        }),
      mountDetail: (host, onSelectSlug, repairPlacement) => {
        packs = mountPacksPanel({
          host,
          document: doc,
          scrollRoot: opts.root,
          runList: packsListCaller,
          // D-321 S7 — a pack that needs an update says so on its own page too.
          ...(opts.packsUnrunnableCaller !== undefined ? { runUnrunnable: opts.packsUnrunnableCaller } : {}),
          // D-321 W2 — each used pack's state, in the list's words.
          packNeedsOf: (slug: string) => latestNeeds.find((need) => need.slug === slug)?.labels,
          packMissingOf: (slug: string) => latestNeeds.find((need) => need.slug === slug)?.missing,
          ...(opts.onPermissionRepair ? { onPermissionRepair: opts.onPermissionRepair } : {}),
          ...(opts.initialPermissionRepairReturn ? { initialPermissionRepairReturn: opts.initialPermissionRepairReturn } : {}),
          onSelectSlug,
          ...(opts.initialPackSlug !== undefined
            ? { initialSlug: opts.initialPackSlug }
            : {}),
          ...(opts.initialPackViewId !== undefined
            ? { initialAppViewId: opts.initialPackViewId }
            : {}),
          ...(opts.initialPackViewTarget !== undefined
            ? { initialAppViewTarget: opts.initialPackViewTarget }
            : {}),
          onAppViewNavigate: syncPackView,
          ...(opts.pinnedApps !== undefined ? { pinnedApps: opts.pinnedApps } : {}),
          ...(opts.onTogglePin !== undefined ? { onTogglePin: opts.onTogglePin } : {}),
          ...(runInstallWithGrant !== undefined
            ? { runInstall: runInstallWithGrant }
            : {}),
          ...(opts.packsUninstallCaller !== undefined
            ? { runUninstall: opts.packsUninstallCaller }
            : {}),
          ...(opts.supervisionListCaller !== undefined
            ? { runSupervisionList: opts.supervisionListCaller }
            : {}),
          ...(opts.supervisionSetCaller !== undefined
            ? { runSupervisionSet: opts.supervisionSetCaller }
            : {}),
          // Reuse the Local-tools reachability universe caller so a daemon row
          // can show "not installed" + gate Start/Auto when its binary isn't on PATH.
          ...(opts.localToolsUniverseCaller !== undefined
            ? { runReachabilityUniverse: opts.localToolsUniverseCaller }
            : {}),
          ...(opts.connectionsListCaller !== undefined
            ? { runConnectionList: opts.connectionsListCaller }
            : {}),
          // R3 — by-PACK Access. The contracts list prefers the dedicated caller
          // (its flag family matches grant read/write/catalog) and falls back to
          // the local-tools copy; cli list/set REUSE the local-tools callers
          // (same rpcs); the grant read/write + catalog callers are new.
          ...(opts.accessContractsCaller !== undefined
            || opts.localToolsContractsCaller !== undefined
            ? {
                runListContracts:
                  opts.accessContractsCaller ?? opts.localToolsContractsCaller,
              }
            : {}),
          ...(opts.sellerOverviewCaller !== undefined
            ? { runSellerOverview: opts.sellerOverviewCaller }
            : {}),
          ...(opts.packConnectionsCallers !== undefined
            ? { runPackConnections: opts.packConnectionsCallers }
            : {}),
          ...(opts.packProgramsCallers !== undefined
            ? { runPackPrograms: opts.packProgramsCallers }
            : {}),
          // ── Use tab ──
          ...(opts.recipesListCaller !== undefined
            ? { runRecipeList: opts.recipesListCaller }
            : {}),
          ...(opts.recipeExecuteCaller !== undefined
            ? { runRecipeExecute: opts.recipeExecuteCaller }
            : {}),
          ...(opts.automationDishesCallers !== undefined
            ? { runAutomationDishes: opts.automationDishesCallers }
            : {}),
          ...(opts.fileReadCaller !== undefined
            ? { runFileRead: opts.fileReadCaller }
            : {}),
          ...(opts.recordRefSearchCaller !== undefined
            ? { runRecordRefSearch: opts.recordRefSearchCaller }
            : {}),
          // The app view owns the result lifecycle: a task's returned output
          // replaces the launcher with a receipt/detail, and returning from a
          // successful write refreshes the open browse view.
          ...(opts.openMonthlyRetainers ? { openMonthlyRetainers: opts.openMonthlyRetainers } : {}),
          ...(opts.expenseClaims ? { expenseClaims: opts.expenseClaims } : {}),
          ...(opts.unbilledHours ? { unbilledHours: opts.unbilledHours } : {}),
          ...(opts.openRunModal !== undefined
            ? { openRunModal: opts.openRunModal }
            : {}),
          ...(opts.contractGrantReadCaller !== undefined
            ? { runContractGrantRead: opts.contractGrantReadCaller }
            : {}),
          ...(opts.contractGrantWriteCaller !== undefined
            ? { runContractGrantWrite: opts.contractGrantWriteCaller }
            : {}),
          ...(opts.catalogOperationsCaller !== undefined
            ? { runCatalogOperations: opts.catalogOperationsCaller }
            : {}),
          ...(opts.ownerOperationInventoryCaller !== undefined
            ? { runOwnerOperationInventory: opts.ownerOperationInventoryCaller }
            : {}),
          ...(opts.ownerOperationListCaller !== undefined
            ? { runOwnerOperationList: opts.ownerOperationListCaller }
            : {}),
          ...(opts.ownerOperationUpsertCaller !== undefined
            ? { runOwnerOperationUpsert: opts.ownerOperationUpsertCaller }
            : {}),
          ...(opts.ownerOperationDeleteCaller !== undefined
            ? { runOwnerOperationDelete: opts.ownerOperationDeleteCaller }
            : {}),
          ...(opts.ownerOperationProveCaller !== undefined
            ? { runOwnerOperationProve: opts.ownerOperationProveCaller }
            : {}),
          ...(opts.ownerOperationProofsCaller !== undefined
            ? { runOwnerOperationProofs: opts.ownerOperationProofsCaller }
            : {}),
          ...(opts.ownerChecksRpc !== undefined ? { runOwnerChecks: opts.ownerChecksRpc } : {}),
          ...(opts.localToolsListCaller !== undefined
            ? { runCliReachabilityList: opts.localToolsListCaller }
            : {}),
          ...(opts.localToolsSetCaller !== undefined
            ? { runCliReachabilitySet: opts.localToolsSetCaller }
            : {}),
          // Resolve + install-by-slug (grant-wrapped) — a detail for a
          // marketplace pack (not bundled) resolves via these + installs by slug.
          ...(opts.packsResolveCaller !== undefined
            ? { runResolvePack: opts.packsResolveCaller }
            : {}),
          ...(opts.editPackInKitchen ? { editPackInKitchen: opts.editPackInKitchen } : {}),
          ...(opts.copyPackInKitchen ? { copyPackInKitchen: opts.copyPackInKitchen } : {}),
          ...(opts.packUpdateCaller ? { packUpdateCaller: opts.packUpdateCaller } : {}),
          ...(opts.packRemovalCaller ? { packRemovalCaller: opts.packRemovalCaller } : {}),
          ...(opts.packRepairCaller ? { packRepairCaller: opts.packRepairCaller, repairPlacement } : {}),
          ...(opts.packUpdateRegressionCaller ? { packUpdateRegressionCaller: opts.packUpdateRegressionCaller } : {}),
          ...(opts.packsInstallPreviewCaller !== undefined
            ? { runInstallPreview: opts.packsInstallPreviewCaller }
            : {}),
          ...(opts.packsUninstallPreviewCaller !== undefined
            ? { runUninstallPreview: opts.packsUninstallPreviewCaller }
            : {}),
          ...(runInstallBySlugWithGrant !== undefined
            ? { runInstallBySlug: runInstallBySlugWithGrant }
            : {}),
          ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
        });
        return packs;
      },
      ...(opts.initialPackSlug !== undefined
        ? { initialSlug: opts.initialPackSlug }
        : {}),
      // Back on the list, its count is read again: the owner may have changed a setting on the pack's page.
      onNavigate: (slug) => {
        syncPacksHash(slug);
        if (slug === null) void ownerSettings?.refresh();
      },
      // The Add-by-slug/URL affordance needs a resolve-capable host.
      enableAdd: opts.packsResolveCaller !== undefined,
      headerActions,
      listAlerts,
      ...(worklist ? { managementContent } : {}),
      onCatalogueChange: (showing) => {
        showingCatalogue = showing;
        routeRoot.toggleAttribute?.('data-packs-catalogue', showing);
        subtitle.hidden = showing;
        placeWorklists();
      },
      ...(ownerSettings !== null ? { listLine: ownerSettings.element } : {}),
    });
    void ownerSettings?.refresh();
  } else {
    appendUnavailable(
      doc,
      packsSection,
      'Installing packs is not available on this server yet.',
    );
  }
  routeRoot.appendChild(packsSection);
  placeWorklists();
  worklist?.mount(signInsHost);

  // No second section — the roster-wide "Local tools" grid is retired (header
  // note). Per-pack cli reachability lives in the detail's ACCESS section; the
  // per-contract view lives on `#contracts`.
  opts.root.appendChild(routeRoot);

  // ── D-282 B4: the open view redraws when its pack's data moves ──────────
  //
  // ⛔⛔ `refreshAppView()` HAS EXISTED, IMPLEMENTED, SINCE THE USE TAB SHIPPED AND
  // NOTHING EVER CALLED IT. `refresh()`'s own doc comment anticipated this — *"use
  // after a known pack mutation happened elsewhere (e.g. a future broadcast
  // subscription lands)"* — and until now no such subscription existed, so a write by
  // a schedule, a webhook, the AI, a peer or the owner's other device left the page
  // showing yesterday's rows until its tab was re-selected.
  //
  // ⚠ A KIND THE CLIENT DOES NOT NAME NEVER ARRIVES. `records` is in
  // `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` for this listener; without that entry the server
  // fans nothing here and the handler below is dead on the wire, which is exactly how
  // `chat.data_diagnosis_resolved` sat handled-but-unsubscribed for two and a half
  // weeks.
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const panelState = (): OpenPackViewState | null => packs === null ? null : {
    selected_slug: packs.getSelectedSlug(),
    publisher: packs.getPacks().find((pack) => pack.slug === packs?.getSelectedSlug())?.publisher
      ?? null,
    unsaved: packs.hasUnsavedChanges(),
    in_flight: packs.hasInFlightWork(),
  };
  const unsubscribeRecords = opts.subscribe?.('records', (event) => {
    if (disposed || !shouldRefreshOpenPackView(event, panelState())) return;
    // ⚠ COALESCE. One `foreach` writing fifty rows emits fifty events, and a view is
    // a RECIPE RUN — fifty of them would be a self-inflicted load test. The trailing
    // edge is the right one: redraw once the burst settles.
    if (refreshTimer !== undefined) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      // ⛔ RE-CHECK ON THE TRAILING EDGE. The owner may have started typing into a
      // grid during the 400ms the burst was settling, and the decision that opened
      // this timer is by then stale.
      if (disposed || !shouldRefreshOpenPackView(event, panelState())) return;
      packs?.refreshAppView();
    }, 400);
  });

  let disposed = false;
  return {
    packsPanel: () => packs,
    getRunPageContext: () => packs?.getRunPageContext() ?? null,
    cliGrantDialog: () => cliGrantDialog,
    whenLoaded: () => packs?.whenLoaded() ?? Promise.resolve(),
    hasInFlightWork: () => packs?.hasInFlightWork() === true || worklist?.busy() === true,
    inFlightWorkPrompt: () => packs?.isActivating?.()
      ? 'Stop setting up automations and leave? A save already sent may still finish.'
      : packs?.hasInFlightWork() === true || worklist?.busy() === true
      ? 'A pack action is still in progress. Leave Packs anyway?'
      : null,
    hasUnsavedChanges: () => packs?.hasUnsavedChanges() === true,
    unsavedChangesPrompt: () => packs?.hasUnsavedChanges() === true
      ? 'This pack result has unsaved table changes. Leave Packs anyway?'
      : null,
    getRecoveryContextFreshness: () =>
      packs !== null && packs.getListError() === null
        ? 'current'
        : 'unavailable',
    ...(packs !== null
      ? {
          retryRecoveryContext: async (): Promise<void> => {
            packs?.refresh();
            await packs?.whenLoaded();
          },
        }
      : {}),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      worklist?.dispose(); for (const unsubscribe of worklistUnsubs) unsubscribe();
      ownerSettings?.dispose(); for (const unsubscribe of ownerSettingsUnsubs) unsubscribe();
      // Reverse of construction: Packs surface → cli grant dialog. The surface
      // owns BOTH the browse list + the detail panel, so disposing it tears both
      // down (don't also dispose `packs` — double-dispose).
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
      unsubscribeRecords?.();
      if (packsSurface !== null) packsSurface.dispose();
      if (cliGrantDialog !== null) cliGrantDialog.dispose();
      try {
        opts.root.removeChild(routeRoot);
      } catch {
        routeRoot.remove();
      }
    },
  };
};
