import { mountPermissionRegressionPanel } from './permission-regression-panel.js';
import {
  CALLER_PREAPPROVAL_PANEL_ATTR,
  CALLER_PREAPPROVAL_PANEL_STYLES,
  mountCallerPreapprovalPanel,
  type CallerPreapprovalPanelCallers,
  type CallerPreapprovalPanelMount,
} from './caller-preapproval-panel.js';
import {
  APPROVAL_AHEAD_STYLES,
  mountApprovalAheadBar,
  type ApprovalAheadBarMount,
  type ApprovalAheadCallers,
} from './approval-ahead-bar.js';
import { APP_CALLS_STYLES, mountAppCallsBlock, type AppCallsBlockMount, type AppCallsCaller } from './app-calls-block.js';
import { mountSignInMailLine, SIGN_IN_MAIL_STYLES, type SignInMailCallers, type SignInMailLineMount } from './sign-in-mail-line.js';
import type {
  AiAutomationLearnedEnd, AiAutomationLearnedEndRequest, AiAutomationLearnedList, AiAutomationLearnedRequest, Conn,
  ServerRpcRegistry,
} from '@recued/contracts';
/** Top-level Contracts route: Built-in / Customer / Others inventories, with a
 *  tabbed detail view for one editable contract at a time.
 *
 *  `#contracts/<id>` remains addressable for ordinary contracts,
 *  server-managed reception/webhook contracts, and Seller-owned customer
 *  templates. Customer instances and short-lived gate grants stay in their
 *  owning product surfaces. The hidden `public_anonymous` sentinel remains a
 *  fail-closed runtime floor; the Built-in tab lists the real stored door
 *  contracts whose grants the owner can edit without exposing generic revoke
 *  or door-type controls.
 *
 *  Owner/self remains the Layer-1 boolean-access surface. Ambient staged-trust
 *  and scoped proposals stay dormant when empty and render after the primary
 *  inventory rather than competing with contract discovery.
 */

import {
  OWNER_CONTRACT_ID,
  derivedDoorType,
  isKeyAuthorityContract,
  isStandingContractDefinition,
  type ContractGrantKind,
  type ContractDefinitionView,
  type ContractListRequest,
  contractUsePeriod,
  isUsageCapPeriod,
  USAGE_CAP_PERIODS,
  type ContractLifecycleState,
  type DerivedDoorType,
  type DoorType,
  type KeyAuthority,
  type MintContractRequest,
  type SetContractLimitsRequest,
  type UsageCapPeriod,
} from '@recued/contracts';
import { mountStandingTasksPanel, type StandingTasksOptions } from './standing-tasks-panel.js';
import {
  counted,
  formatClientDateTime,
  USAGE_CAP_PERIOD_OPTION_LABEL,
  USAGE_CAP_PERIOD_REMAINING_SUFFIX,
} from '@recued/ui-shared';
import { PRIMITIVE_STYLES } from '@recued/ui-shared/primitives';
import { renderActionLabel } from '@recued/ui-shared/icon-render';
import { parseShellRoute, serializeShellRoute } from '../shell/route.js';
import { createHierarchicalHistory } from '../shell/hierarchical-navigation.js';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import {
  CONTRACTS_LIST_TABS,
  contractDetailAddress,
  contractsListAddress,
  isContractsListTab,
  parseContractsAddress,
  unparentedContractDetailAddress,
  type ContractsAddress,
  type ContractsListTab,
} from './contracts-navigation.js';

export {
  CONTRACTS_LIST_TABS,
  isContractsListTab,
  type ContractsListTab,
} from './contracts-navigation.js';

import type {
  ContractsListCaller,
  ContractsRevokeCaller,
} from './contracts-panel.js';
import {
  mountSuggestedRulesPanel,
  SUGGESTED_RULES_PANEL_STYLES,
  type SuggestedRulesPanelMount,
  type SuggestionsAcceptCaller,
  type SuggestionsDismissCaller,
  type SuggestionsListCaller,
} from './suggested-rules-panel.js';
import {
  mountWriteRulesPanel,
  WRITE_RULES_PANEL_STYLES,
  type WriteRulesPanelCallers,
  type WriteRulesPanelMount,
} from './write-rules-panel.js';
import {
  CHAIN_RULES_PANEL_STYLES,
  mountChainRulesPanel,
  type ChainRulesPanelCallers,
  type ChainRulesPanelMount,
} from './chain-rules-panel.js';
// D-410 slice 7, part 3 — what the owner's AI automations have learned, beside the chains' rules.
import {
  AI_AUTOMATION_LEARNED_STYLES,
  mountAiAutomationLearnedPanel,
  type AiAutomationLearnedPanel,
} from '../automation/ai-automation-learned.js';
import {
  mountScopedGrantPanel,
  type ScopedGrantPanelMount,
  type ScopedSuggestionsAcceptCaller,
  type ScopedSuggestionsDismissCaller,
  type ScopedSuggestionsListCaller,
} from './scoped-grant-panel.js';
import {
  mountContractGrantsPanel,
  CONTRACT_GRANTS_PANEL_STYLES,
  type ContractGrantsPanelMount,
  type GrantReadCaller,
  type GrantReadByEntryCaller,
  type GrantWriteCaller,
  type GrantContractsCaller,
  type GrantCatalogOperationsCaller,
  type GrantRecipeOpUsageCaller,
  type GrantRecipeListCaller,
  type GrantRegistryDescribeCaller,
  type GrantSetDoorTypesCaller,
  type GrantCliReachabilityListCaller,
  type GrantCliReachabilitySetCaller,
} from './contract-grants-panel.js';
import { CONTRACTS_DETAIL_STYLES } from './contracts-detail-styles.js';
import {
  mountPermissionsPanel,
  PERMISSIONS_CREATE_APPROVAL_ATTR,
  PERMISSIONS_CREATE_FORM_ATTR,
  PERMISSIONS_CREATE_INGREDIENT_ATTR,
  PERMISSIONS_CREATE_MAXRISK_ATTR,
  PERMISSIONS_CREATE_OPERATION_ATTR,
  PERMISSIONS_CREATE_SAVE_ATTR,
  PERMISSIONS_OVERRIDE_CARD_ATTR,
  PERMISSIONS_PANEL_STYLES,
  type PermissionsPanelMount,
} from '../settings/permissions-panel.js';
import type {
  PermissionsDeleteOverrideCaller,
  PermissionsListCatalogOperationsCaller,
  PermissionsListContractsCaller,
  PermissionsListOverridesCaller,
  PermissionsMintContractCaller,
  PermissionsUpsertOverrideCaller,
} from '../settings/permissions-panel.js';
import {
  CONTRACT_KEY_PANEL_STYLES,
  mountContractKeyPanel,
  type ContractKeyIssueCaller,
  type ContractKeyListCaller,
  type ContractKeyPanelMount,
  type ContractKeyRevokeCaller,
} from './contract-key-panel.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import type { RunsListCaller } from '../logs/bootstrap-logs-route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { runPageObject, type RunPageContext } from '../shell/run-page-context.js';

// ════════════════════════════════════════════════════════════════
// Stable test/host hooks
// ════════════════════════════════════════════════════════════════

export const CONTRACTS_ROUTE_STYLES_MARKER = 'data-recued-contracts-route-styles';
export const CONTRACTS_ROUTE_HOST_ATTR = 'data-recued-contracts-route';
export const CONTRACTS_ROUTE_HEADING_ATTR = 'data-recued-contracts-route-heading';
export const CONTRACTS_ROUTE_BODY_ATTR = 'data-recued-contracts-body';
export const CONTRACTS_ROUTE_LOADING_ATTR = 'data-recued-contracts-loading';
export const CONTRACTS_ROUTE_ERROR_ATTR = 'data-recued-contracts-error';
/** D-402 slice F4d — the section on an AI app's page listing what it runs without asking. */
export const CONTRACTS_ROUTE_APP_PREAPPROVALS_ATTR = 'data-recued-contracts-app-preapprovals';
export const CONTRACTS_ROUTE_PROPOSALS_ATTR = 'data-recued-contracts-proposals';
/** The LIST view container. */
export const CONTRACTS_ROUTE_LIST_ATTR = 'data-recued-contracts-list';
/** One contract row (an `<a>`); carries `data-contract-id`. */
export const CONTRACTS_ROUTE_ROW_ATTR = 'data-recued-contracts-row';
export const CONTRACTS_ROUTE_ROW_ID_ATTR = 'data-contract-id';
/** Kind badge (Self / Anonymous / Contract / Template). */
export const CONTRACTS_ROUTE_BADGE_ATTR = 'data-recued-contracts-badge';
/** A server-managed anonymous door contract row. */
export const CONTRACTS_ROUTE_ANONYMOUS_ATTR = 'data-recued-contracts-anonymous';
/** One list-level inventory tab; carries `data-tab`. */
export const CONTRACTS_ROUTE_LIST_TAB_ATTR = 'data-recued-contracts-list-tab';
/** The active list-tab panel; carries `data-tab`. */
export const CONTRACTS_ROUTE_LIST_PANEL_ATTR = 'data-recued-contracts-list-panel';
/** Lifecycle pill; carries `data-state` = the {@link ContractLifecycleState}. */
export const CONTRACTS_ROUTE_PILL_ATTR = 'data-recued-contracts-pill';
/** The DETAIL view container; carries `data-contract-id`. */
export const CONTRACTS_ROUTE_DETAIL_ATTR = 'data-recued-contracts-detail';
/** The focus landing for an exact contract detail. Carries the contract id. */
export const CONTRACTS_ROUTE_DETAIL_HEADING_ATTR =
  'data-recued-contracts-detail-heading';
/** The "← Back to contracts" link in DETAIL. */
export const CONTRACTS_ROUTE_BACK_ATTR = 'data-recued-contracts-back';
/** One tab button in the DETAIL tab strip; carries `data-tab`. */
export const CONTRACTS_ROUTE_TAB_ATTR = 'data-recued-contracts-tab';
/** The DETAIL active-tab body (empty placeholder in delta 1). */
export const CONTRACTS_ROUTE_TAB_BODY_ATTR = 'data-recued-contracts-tab-body';
/** The header "Recent activity → Log" link. */
export const CONTRACTS_ROUTE_ACTIVITY_LINK_ATTR = 'data-recued-contracts-activity-link';
/** D-327 — the list page's "Rules for every agreement" section (`<details>`). */
export const CONTRACTS_ROUTE_RULES_ATTR = 'data-recued-contracts-rules';
/** D-327 — "Change limits" beside Usage and expiry (opens the in-place editor). */
export const CONTRACTS_ROUTE_LIMITS_EDIT_ATTR = 'data-recued-contracts-limits-edit';
/** D-327 — the in-place limits editor and its fields. */
export const CONTRACTS_ROUTE_LIMITS_FORM_ATTR = 'data-recued-contracts-limits-form';
export const CONTRACTS_ROUTE_LIMITS_CAP_ATTR = 'data-recued-contracts-limits-cap';
export const CONTRACTS_ROUTE_LIMITS_PERIOD_ATTR = 'data-recued-contracts-limits-period';
export const CONTRACTS_ROUTE_LIMITS_EXPIRY_ATTR = 'data-recued-contracts-limits-expiry';
export const CONTRACTS_ROUTE_LIMITS_SAVE_ATTR = 'data-recued-contracts-limits-save';
export const CONTRACTS_ROUTE_LIMITS_CANCEL_ATTR = 'data-recued-contracts-limits-cancel';
export const CONTRACTS_ROUTE_LIMITS_ERROR_ATTR = 'data-recued-contracts-limits-error';

// ── New-contract flow (delta 2) ─────────────────────────────────────
/** The `+ New contract` action on the Others tab (toggles the mint form). */
export const CONTRACTS_ROUTE_NEW_BUTTON_ATTR = 'data-recued-contracts-new';
/** Legacy absence-test hook: customer-template authoring now belongs to Seller. */
export const CONTRACTS_ROUTE_NEW_TEMPLATE_BUTTON_ATTR =
  'data-recued-contracts-new-template';
/** The mint form wrapper (revealed by the action). */
export const CONTRACTS_ROUTE_NEW_FORM_ATTR = 'data-recued-contracts-new-form';
/** The `display_name` text input. */
export const CONTRACTS_ROUTE_NEW_NAME_ATTR = 'data-recued-contracts-new-name';
/** One door-type toggle; carries `data-door` (a {@link DoorType}) +
 *  `data-checked` (the stable state hook). */
export const CONTRACTS_ROUTE_NEW_DOOR_ATTR = 'data-recued-contracts-new-door';
/** The optional expiry input (`expiry_at`). */
export const CONTRACTS_ROUTE_NEW_EXPIRY_ATTR = 'data-recued-contracts-new-expiry';
/** The optional usage-cap input (`max_uses`). */
export const CONTRACTS_ROUTE_NEW_CAP_ATTR = 'data-recued-contracts-new-cap';
/** How often the usage cap refills (`use_period`). Beside the cap, because a
 *  period with no count refills nothing — the mint rpc refuses that pair. */
export const CONTRACTS_ROUTE_NEW_CAP_PERIOD_ATTR =
  'data-recued-contracts-new-cap-period';

/** Legacy absence-test hook for the removed generic template form. */
export const CONTRACTS_ROUTE_NEW_TEMPLATE_STATUS_ATTR =
  'data-recued-contracts-new-template-status';
/** The "Create" submit button. */
export const CONTRACTS_ROUTE_NEW_SUBMIT_ATTR = 'data-recued-contracts-new-submit';
/** The mint-form error chip (validation / mint failure). */
export const CONTRACTS_ROUTE_NEW_ERROR_ATTR = 'data-recued-contracts-new-error';

// ── Contract inventory paging ─────────────────────────────────────────
export const CONTRACTS_ROUTE_PAGE_SIZE = 25;
export const CONTRACTS_ROUTE_PAGER_ATTR = 'data-recued-contracts-pager';
export const CONTRACTS_ROUTE_PAGE_STATUS_ATTR = 'data-recued-contracts-page-status';
export const CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR = 'data-recued-contracts-page-previous';
export const CONTRACTS_ROUTE_PAGE_NEXT_ATTR = 'data-recued-contracts-page-next';

const CONTRACTS_PREVIEW_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const CONTRACTS_PREVIEW_ATTR = 'data-recued-contracts-preview';
const CONTRACTS_PREVIEW_OPEN_ATTR = 'data-recued-contracts-preview-open';
const CONTRACTS_PINNED_SELF_ATTR = 'data-recued-contracts-pinned-self';
const CONTRACTS_RULES_OPEN_ATTR = 'data-recued-contracts-rules-open';
const CONTRACTS_GLOBAL_APPROVALS_ATTR = 'data-recued-contracts-global-preapprovals';
const CONTRACTS_APPROVALS_OPEN_ATTR = 'data-recued-contracts-global-approvals-open';
const CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR = 'data-recued-contracts-inventory-workspace-open';

// ── Connect tab (delta 2) ───────────────────────────────────────────
/** The Connect tab's content host (snippets + the contract-credential panel). */
export const CONTRACTS_ROUTE_CONNECT_HOST_ATTR = 'data-recued-contracts-connect';
/** One how-to-connect snippet card; carries the client id as its value. */
export const CONTRACTS_ROUTE_SNIPPET_ATTR = 'data-recued-contracts-snippet';
/** The "contract connect is unavailable on this server" note (callers unwired). */
export const CONTRACTS_ROUTE_UNAVAILABLE_ATTR = 'data-recued-contracts-unavailable';

// ── Header L1 controls (delta 3) ────────────────────────────────────
/** One door-type toggle in the detail header (L1 door open/close). Carries
 *  `data-door` (a {@link DoorType}) + `data-backed` (`true`/`false`). */
export const CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR = 'data-recued-contracts-door-toggle';
/** The Revoke kill-switch — first stage (arms the confirm) / in-flight label. */
export const CONTRACTS_ROUTE_REVOKE_ATTR = 'data-recued-contracts-revoke';
/** The armed "Confirm" button (second stage — commits the revoke). */
export const CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR = 'data-recued-contracts-revoke-confirm';
/** The armed "Cancel" button (disarms the confirm). */
export const CONTRACTS_ROUTE_REVOKE_CANCEL_ATTR = 'data-recued-contracts-revoke-cancel';
/** A header control error chip (door-toggle / revoke failure). */
export const CONTRACTS_ROUTE_HEAD_ERROR_ATTR = 'data-recued-contracts-head-error';

// Same-surface hash navigation remounts this route. Carry only the exact Back
// target across that short boundary, scoped to the owning document and consumed
// by the first list paint so it cannot leak into later Contracts visits.
const pendingListFocusByDocument = new WeakMap<Document, string>();

// ════════════════════════════════════════════════════════════════
// MCP client snippets (pure helpers — consumed by the delta-2 Connect tab)
// ════════════════════════════════════════════════════════════════

const TOKEN_PLACEHOLDER = '<this contract\'s key>';

export interface McpClientSnippet {
  readonly id:
    | 'claude' | 'claude-code' | 'chatgpt' | 'chatgpt-http' | 'cursor' | 'cline' | 'codex' | 'codex-plugin'
    | 'openclaw' | 'custom';
  readonly label: string;
  /** What to paste: a config file's content, or a command. */
  readonly body: string;
  /** Lines shown under `body`: a step the paste still needs, or what to use on
   *  an older server. Plain text, never focusable, so each client is one stop
   *  in the examples' tab order. */
  readonly notes?: ReadonlyArray<McpClientSnippetNote>;
}

export interface McpClientSnippetNote {
  readonly text: string;
  /** A command or a piece of config, shown as code after `text`. */
  readonly code?: string;
}

/** The first Recued with `recued mcp-key` (D-334). The web app does not know the
 *  server's version and can be newer than it, so a snippet that needs the
 *  command says so. */
export const MCP_APP_KEY_SINCE = '26.10.30';

/** The name Claude Desktop's config gives its `recued --mcp`, for its saved key. */
export const CLAUDE_DESKTOP_APP_NAME = 'claude-desktop';

/** The name the ChatGPT desktop app's config gives its `recued --mcp`, for its saved key. */
export const CHATGPT_DESKTOP_APP_NAME = 'chatgpt-desktop';

/** First line of a ChatGPT desktop app entry. The app writes its MCP servers to Codex's
 *  file, and Codex reads the same one, so a second `[mcp_servers.recued]` there (the
 *  Codex entry's, say) makes the whole file invalid for both apps. */
const CODEX_CONFIG_FILE_LINE = '# ~/.codex/config.toml, which Codex shares: keep one recued entry';

/** The Agent Plugins package for Codex and other plugin hosts (public on GitHub). */
export const RECUED_AGENT_PLUGIN_REPO = 'recued/agent-plugin';

const RECUED_PATH_PLACEHOLDER = '<full path to recued: run `which recued`, or `where recued` on Windows>';

/** OpenClaw's own placeholder, expanded from its environment when it connects.
 *  Literal text, not a template: the saved server definition holds this, and the
 *  key stays in `~/.openclaw/.env`. */
const OPENCLAW_KEY_REFERENCE = 'Bearer ${RECUED_MCP_TOKEN}';

export const mcpEndpointFromServerUrl = (serverUrl: string): string => {
  try {
    const url = new URL(serverUrl);
    if (url.protocol === 'wss:') url.protocol = 'https:';
    if (url.protocol === 'ws:') url.protocol = 'http:';
    url.pathname = '/mcp';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return `${serverUrl.replace(/\/+$/, '').replace(/\/ws$/, '')}/mcp`;
  }
};

export const buildMcpClientSnippets = (
  serverUrl: string,
): ReadonlyArray<McpClientSnippet> => {
  const endpoint = mcpEndpointFromServerUrl(serverUrl);
  const remoteJsonConfig = (transport: Record<string, string> = {}): string => JSON.stringify(
    {
      mcpServers: {
        recued: {
          ...transport,
          url: endpoint,
          headers: {
            Authorization: `Bearer ${TOKEN_PLACEHOLDER}`,
          },
        },
      },
    },
    null,
    2,
  );
  // Claude Desktop's config file starts local servers only, so a `url` entry
  // there never connects (remote servers go through its Connectors, which want
  // OAuth, not a key). Recued's own stdio mode is that local server. A desktop
  // app does not get the shell's PATH, so `command` is the full path.
  //
  // 🔑 The key is not in it (D-334): the config names the app, and the owner
  // saves the key with Recued, so it never sits in Claude Desktop's settings
  // file. ⛔ A server before `MCP_APP_KEY_SINCE` reads `claude-desktop` as an
  // unknown command and prints its help onto the stream Claude Desktop reads,
  // so the second note gives the old form.
  const claudeDesktopConfig = JSON.stringify(
    {
      mcpServers: {
        recued: {
          command: RECUED_PATH_PLACEHOLDER,
          args: ['--mcp', '--app', CLAUDE_DESKTOP_APP_NAME],
        },
      },
    },
    null,
    2,
  );

  return [
    {
      id: 'claude',
      label: "Claude Desktop, on the server's computer",
      body: claudeDesktopConfig,
      notes: [
        {
          text: 'Then, in a terminal on the same computer, run this and paste this contract\'s key when it asks:',
          code: `recued mcp-key set --app ${CLAUDE_DESKTOP_APP_NAME}`,
        },
        {
          text: `Recued before ${MCP_APP_KEY_SINCE} has no mcp-key. There, use these lines in place of "args":`,
          code: `"args": ["--mcp"], "env": { "RECUED_MCP_TOKEN": "${TOKEN_PLACEHOLDER}" }`,
        },
      ],
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      body: `claude mcp add --transport http recued ${endpoint} --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`,
    },
    // The ChatGPT desktop app (the Codex app, renamed 2026-12) keeps its MCP servers in
    // Codex's `config.toml` and connects from the owner's own computer, so the door
    // needs neither OAuth nor a public address. On the server's computer it runs
    // Recued's stdio mode, as Claude Desktop does, and the key stays with Recued (D-334).
    // ⛔ Its form takes ONE argument per entry: `--mcp --app chatgpt-desktop` typed into
    // one entry reached `recued` as one word, which it now refuses (`findJoinedOptions`).
    // The command is a TOML literal string, so a Windows path's backslashes paste as is.
    // Tested 2026-12-20: a Chat in the desktop app called `recued_actionStatus` and got
    // Recued's own reply, this way and over HTTP below.
    {
      id: 'chatgpt',
      label: "ChatGPT desktop app, on the server's computer",
      body: [
        CODEX_CONFIG_FILE_LINE,
        '[mcp_servers.recued]',
        `command = '${RECUED_PATH_PLACEHOLDER}'`,
        `args = ["--mcp", "--app", "${CHATGPT_DESKTOP_APP_NAME}"]`,
      ].join('\n'),
      notes: [
        { text: 'Or in the app: Settings, MCP servers, Add server, STDIO. Give each argument its own entry.' },
        {
          text: 'Then, in a terminal on the same computer, run this and paste this contract\'s key when it asks:',
          code: `recued mcp-key set --app ${CHATGPT_DESKTOP_APP_NAME}`,
        },
        {
          text: `Recued before ${MCP_APP_KEY_SINCE} has no mcp-key. There, use the ChatGPT desktop app entry below instead.`,
        },
      ],
    },
    // From any other computer: Streamable HTTP, the key in a header. ⛔ Not in the
    // form's bearer token field, which takes an environment variable's NAME, and a
    // desktop app sees none of the terminal's variables: a key pasted there failed as
    // "Environment variable recued_… … is not set", and the app wrote it to its log.
    {
      id: 'chatgpt-http',
      label: 'ChatGPT desktop app',
      body: [
        CODEX_CONFIG_FILE_LINE,
        '[mcp_servers.recued]',
        `url = "${endpoint}"`,
        `http_headers = { Authorization = "Bearer ${TOKEN_PLACEHOLDER}" }`,
      ].join('\n'),
      notes: [
        {
          text: 'Or in the app: Settings, MCP servers, Add server, Streamable HTTP, with this address and an '
            + 'Authorization header. Leave the bearer token field empty: it takes the name of a variable, not the key.',
        },
      ],
    },
    { id: 'cursor', label: 'Cursor', body: remoteJsonConfig() },
    // Without `type`, Cline uses the older SSE transport.
    { id: 'cline', label: 'Cline', body: remoteJsonConfig({ type: 'streamableHttp' }) },
    {
      id: 'codex',
      label: 'Codex',
      body: [
        '[mcp_servers.recued]',
        `url = "${endpoint}"`,
        'bearer_token_env_var = "RECUED_MCP_TOKEN"',
      ].join('\n'),
      notes: [
        {
          text: 'The ChatGPT desktop app reads this file too, but not your terminal\'s variables. '
            + 'For the app, use a ChatGPT desktop app entry above instead.',
        },
      ],
    },
    // On the server's computer Codex can load Recued as a plugin instead. A
    // plugin carries no key and Codex passes none to a plugin's server, so the
    // owner saves it with Recued (D-334): Codex names the app by the folder it
    // gives the plugin, which `recued mcp-key set` lists once Codex has started
    // it. Tested 2026-10-30: Codex 0.164 installed the plugin from GitHub, saw no
    // tools, and after `mcp-key set` and a restart called the contract's tool on
    // the released 26.10.30.
    {
      id: 'codex-plugin',
      label: "Codex plugin, on the server's computer",
      body: [
        `codex plugin marketplace add ${RECUED_AGENT_PLUGIN_REPO}`,
        'codex plugin add recued@recued',
      ].join('\n'),
      notes: [
        {
          text: 'Start Codex once, so Recued notes it. Then run this, choose the entry under .codex/plugins, '
            + 'paste this contract\'s key when it asks, and restart Codex:',
          code: 'recued mcp-key set',
        },
        {
          text: `Recued before ${MCP_APP_KEY_SINCE} has no mcp-key, so the plugin gets no tools there. `
            + 'Use the Codex entry above instead.',
        },
      ],
    },
    // OpenClaw's gateway runs as a service, which does not see the shell's
    // variables but does load `~/.openclaw/.env`, so the key goes there and the
    // command carries only OpenClaw's placeholder for it. Tested against a live
    // door on 2026-10-26 (OpenClaw 2026.10.5).
    {
      id: 'openclaw',
      label: 'OpenClaw',
      body: [
        '# ~/.openclaw/.env',
        `RECUED_MCP_TOKEN=${TOKEN_PLACEHOLDER}`,
        '',
        `openclaw mcp set recued '${JSON.stringify({
          url: endpoint,
          transport: 'streamable-http',
          headers: { Authorization: OPENCLAW_KEY_REFERENCE },
        })}'`,
        'openclaw daemon restart',
      ].join('\n'),
    },
    {
      id: 'custom',
      label: 'Another AI app',
      body: [
        `url: ${endpoint}`,
        `Authorization: Bearer ${TOKEN_PLACEHOLDER}`,
      ].join('\n'),
    },
  ];
};

// ════════════════════════════════════════════════════════════════
// Styles
// ════════════════════════════════════════════════════════════════

const CONTRACTS_ROUTE_CHROME_STYLES = `
[${CONTRACTS_ROUTE_HOST_ATTR}] {
  /* Inherit the shell's light/dark tokens (index.html :root) instead of
     hard-pinning light values. */
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: var(--wc-content-max, 1080px);
  margin: 0 auto;
  padding: 16px;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_BODY_ATTR}],
[${CONTRACTS_ROUTE_LIST_PANEL_ATTR}],
[${CONTRACTS_ROUTE_LIST_ATTR}],
[${CONTRACTS_ROUTE_DETAIL_ATTR}],
[${CONTRACTS_ROUTE_TAB_BODY_ATTR}],
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_BODY_ATTR}] > *,
[${CONTRACTS_ROUTE_LIST_PANEL_ATTR}] > *,
[${CONTRACTS_ROUTE_DETAIL_ATTR}] > *,
[${CONTRACTS_ROUTE_TAB_BODY_ATTR}] > *,
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] > * {
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  margin-bottom: 10px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-title {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-action-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-action-icon > svg { flex-shrink: 0; }
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-link {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  padding: 4px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--accent);
  text-decoration: none;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-link:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-section-copy {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.45;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-inventory-section {
  margin: 0 0 24px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-inventory-section > .contracts-section-copy {
  margin: 0 0 10px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0 0 12px;
  border-bottom: 1px solid var(--border);
}
[${CONTRACTS_ROUTE_LIST_TAB_ATTR}] {
  box-sizing: border-box;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}
[${CONTRACTS_ROUTE_LIST_TAB_ATTR}][aria-selected="true"] {
  color: var(--fg);
  border-bottom-color: var(--accent);
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  margin-bottom: 4px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-section-head > .contracts-seller-link {
  box-sizing: border-box;
  min-height: 44px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  padding-inline: 12px;
  font-weight: 600;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
[${CONTRACTS_ROUTE_LOADING_ATTR}],
[${CONTRACTS_ROUTE_ERROR_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  font-size: 13px;
  color: var(--muted);
  padding: 10px 0;
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_ERROR_ATTR}] {
  color: var(--danger, #b3261e);
}

/* ── LIST ───────────────────────────────────────────────────────── */
[${CONTRACTS_ROUTE_LIST_ATTR}] {
  display: grid;
  gap: 6px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
[${CONTRACTS_ROUTE_LIST_ATTR}] > li {
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_ROW_ATTR}] {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  max-width: 100%;
  align-items: center;
  gap: 3px 8px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-subtle);
  text-decoration: none;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_ROW_ATTR}] > * {
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_ROW_ATTR}]:hover {
  border-color: var(--accent);
}
[${CONTRACTS_ROUTE_ROW_ATTR}] .contracts-row-name {
  grid-area: 1 / 1;
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_ROW_ATTR}] > [${CONTRACTS_ROUTE_PILL_ATTR}] {
  grid-area: 1 / 2;
  justify-self: end;
}
[${CONTRACTS_ROUTE_ROW_ATTR}] > [${CONTRACTS_ROUTE_BADGE_ATTR}] {
  display: none;
}
[${CONTRACTS_ROUTE_ROW_ATTR}] > [${CONTRACTS_ROUTE_BADGE_ATTR}][data-kind="door"] {
  display: inline-block;
  grid-area: 2 / 2;
  justify-self: end;
}
[${CONTRACTS_ROUTE_ROW_ATTR}] .contracts-row-meta {
  grid-column: 1 / -1;
  grid-row: 2;
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_ROW_ATTR}]:has(> [${CONTRACTS_ROUTE_BADGE_ATTR}][data-kind="door"]) .contracts-row-meta {
  grid-column: 1;
}
[${CONTRACTS_ROUTE_ANONYMOUS_ATTR}] {
  cursor: pointer;
}

/* ── badge + pill ───────────────────────────────────────────────── */
[${CONTRACTS_ROUTE_BADGE_ATTR}] {
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--muted);
}
[${CONTRACTS_ROUTE_BADGE_ATTR}][data-kind="self"] {
  color: var(--accent);
  border-color: var(--accent);
}
[${CONTRACTS_ROUTE_BADGE_ATTR}][data-kind="door"] {
  color: var(--fg);
  border-color: var(--border-strong, var(--border));
}
[${CONTRACTS_ROUTE_PILL_ATTR}] {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-sunk, var(--surface));
  color: var(--muted);
}
[${CONTRACTS_ROUTE_PILL_ATTR}][data-state="active"] {
  color: #0a7d33;
  background: color-mix(in srgb, #0a7d33 14%, transparent);
}
[${CONTRACTS_ROUTE_PILL_ATTR}][data-state="revoked"],
[${CONTRACTS_ROUTE_PILL_ATTR}][data-state="expired"],
[${CONTRACTS_ROUTE_PILL_ATTR}][data-state="exhausted"] {
  color: var(--danger, #b3261e);
  background: color-mix(in srgb, var(--danger, #b3261e) 12%, transparent);
}

/* ── contract inventory paging ────────────────────────────────────── */
[${CONTRACTS_ROUTE_PAGER_ATTR}] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 4px 8px;
  min-height: 44px;
}
[${CONTRACTS_ROUTE_PAGE_STATUS_ATTR}] {
  flex: 1 1 12ch;
  font-size: 12px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR}],
[${CONTRACTS_ROUTE_PAGE_NEXT_ATTR}] {
  box-sizing: border-box;
  min-height: 44px;
  min-width: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR}][disabled],
[${CONTRACTS_ROUTE_PAGE_NEXT_ATTR}][disabled] {
  opacity: 0.5;
  cursor: default;
}

[${CONTRACTS_PREVIEW_ATTR}], [${CONTRACTS_PINNED_SELF_ATTR}]:empty { display: none; }
@media ${CONTRACTS_PREVIEW_MEDIA} {
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-workspace {
    display: grid;
    grid-template-columns: minmax(300px, 38%) minmax(0, 1fr);
    block-size: clamp(300px, calc(100dvh - 280px), 720px);
    gap: 16px;
    margin-top: 12px;
  }
  .contracts-list-workspace:has([${CONTRACTS_PINNED_SELF_ATTR}]):has([${CONTRACTS_ROUTE_LIST_ATTR}]:empty) {
    block-size: auto;
    min-block-size: 172px;
  }
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-workspace:has(> [${CONTRACTS_PREVIEW_ATTR}]:empty):not(:has(> [${CONTRACTS_ROUTE_NEW_FORM_ATTR}])) {
    grid-template-columns: minmax(0, 1fr);
    block-size: auto;
  }
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-roster,
  [${CONTRACTS_PREVIEW_ATTR}] {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
  }
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-roster {
    display: grid;
    grid-area: 1 / 1;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .contracts-roster > .contracts-section-copy { padding: 12px; }
  .contracts-roster:has(> [${CONTRACTS_PINNED_SELF_ATTR}]:not(:empty)) {
    grid-template-rows: auto auto minmax(0, 1fr);
  }
  [${CONTRACTS_PINNED_SELF_ATTR}] {
    list-style: none;
    margin: 0;
    padding: 6px;
    border-bottom: 1px solid var(--border);
  }
  .contracts-roster > [${CONTRACTS_ROUTE_LIST_ATTR}] {
    align-content: start;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    gap: 2px;
    margin: 0;
    padding: 4px;
  }
  .contracts-roster [${CONTRACTS_ROUTE_ROW_ATTR}] {
    min-height: 46px;
    padding: 4px 8px;
    border-color: transparent;
    background: var(--surface);
  }
  .contracts-roster [${CONTRACTS_ROUTE_ROW_ATTR}]:hover { background: var(--surface-subtle); }
  .contracts-roster [${CONTRACTS_ROUTE_ROW_ATTR}][aria-current="true"] {
    border-color: var(--accent);
    background: var(--accent-weak);
  }
  .contracts-roster [${CONTRACTS_ROUTE_ROW_ATTR}]:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .contracts-list-workspace [${CONTRACTS_ROUTE_PILL_ATTR}][data-state="active"] {
    color: var(--ok, var(--fg));
    background: var(--ok-soft, var(--surface-sunk));
    border: 1px solid var(--border);
  }
  .contracts-roster > [${CONTRACTS_ROUTE_PAGER_ATTR}] {
    border-bottom: 1px solid var(--border);
    padding: 4px 8px;
  }
  .contracts-roster > [${CONTRACTS_ROUTE_PAGER_ATTR}] > button {
    min-height: 36px;
  }
  [${CONTRACTS_PREVIEW_ATTR}] {
    display: grid;
    grid-area: 1 / 2;
    align-content: start;
    overflow: auto;
    overscroll-behavior: contain;
    gap: 16px;
    padding: 18px;
  }
  [${CONTRACTS_PREVIEW_ATTR}]:empty,
  .contracts-list-workspace:has(> [${CONTRACTS_ROUTE_NEW_FORM_ATTR}]) > [${CONTRACTS_PREVIEW_ATTR}] { display: none; }
  [${CONTRACTS_PREVIEW_ATTR}]:has(> .contracts-section-copy:only-child) { place-content: center; text-align: center; }
  [${CONTRACTS_PREVIEW_ATTR}] .contracts-preview-head {
    display: flex;
    align-items: start;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  [${CONTRACTS_PREVIEW_ATTR}] h3 { flex: 1; margin: 0; min-width: 0; font-size: 18px; overflow-wrap: anywhere; }
  [${CONTRACTS_PREVIEW_ATTR}] dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    gap: 10px 18px;
    margin: 0;
    font-size: 13px;
  }
  [${CONTRACTS_PREVIEW_ATTR}] dt { color: var(--muted); }
  [${CONTRACTS_PREVIEW_ATTR}] dd { margin: 0; overflow-wrap: anywhere; }
  [${CONTRACTS_PREVIEW_ATTR}] dd > .contracts-link { padding-inline: 0; }
  [${CONTRACTS_PREVIEW_ATTR}] .contracts-preview-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  [${CONTRACTS_PREVIEW_ATTR}] .contracts-preview-actions > * {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    text-decoration: none;
    cursor: pointer;
  }
  [${CONTRACTS_PREVIEW_ATTR}] .contracts-preview-actions > [${CONTRACTS_PREVIEW_OPEN_ATTR}] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  [${CONTRACTS_PREVIEW_OPEN_ATTR}][aria-disabled="true"] { opacity: 0.6; }
  [${CONTRACTS_PREVIEW_ATTR}] .contracts-preview-actions > :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
}

/* ── DETAIL ─────────────────────────────────────────────────────── */
[${CONTRACTS_ROUTE_BACK_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  margin-bottom: 12px;
  padding: 4px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--accent);
  text-decoration: none;
}
[${CONTRACTS_ROUTE_BACK_ATTR}]:hover {
  background: var(--accent-weak);
  text-decoration: underline;
}
[${CONTRACTS_ROUTE_BACK_ATTR}]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-detail-head {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-detail-head > * {
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-detail-name {
  min-width: 0;
  max-width: 100%;
  flex: 1 1 180px;
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-detail-limits {
  min-width: 0;
  max-width: 100%;
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-detail-spacer {
  margin-left: auto;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-tabs {
  display: flex;
  gap: 4px;
  margin: 14px 0 0;
  border-bottom: 1px solid var(--border);
}
[${CONTRACTS_ROUTE_TAB_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  appearance: none;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  cursor: pointer;
}
[${CONTRACTS_ROUTE_TAB_ATTR}][aria-selected="true"] {
  color: var(--fg);
  border-bottom-color: var(--accent);
}
[${CONTRACTS_ROUTE_TAB_BODY_ATTR}] {
  padding: 18px 4px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.5;
}

/* ── header L1 controls (door toggle + revoke) ──────────────────── */
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-door {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-door-label {
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-weight: 600;
}
[${CONTRACTS_ROUTE_LIMITS_EDIT_ATTR}] {
  appearance: none;
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_LIMITS_FORM_ATTR}] {
  flex-basis: 100%;
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-subtle);
}
[${CONTRACTS_ROUTE_LIMITS_FORM_ATTR}] .contracts-new-field {
  display: grid;
  min-width: 0;
  max-width: 32rem;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_LIMITS_FORM_ATTR}] :is(input, select) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  font: inherit;
  font-size: 13px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
}
[${CONTRACTS_ROUTE_LIMITS_FORM_ATTR}] .contracts-section-copy {
  margin: 0;
}
[${CONTRACTS_ROUTE_LIMITS_SAVE_ATTR}],
[${CONTRACTS_ROUTE_LIMITS_CANCEL_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: none;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_LIMITS_SAVE_ATTR}] {
  color: var(--accent);
  border-color: var(--accent);
}
[${CONTRACTS_ROUTE_LIMITS_ERROR_ATTR}] {
  margin: 0;
  font-size: 13px;
  color: var(--danger, #b3261e);
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-door-hint {
  flex-basis: 100%;
  font-size: 12px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 5px;
  border-radius: 6px;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}]:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}] input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
  cursor: inherit;
}
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}] input[disabled],
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}] input[aria-disabled="true"] {
  opacity: 0.6;
  cursor: default;
}
[${CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR}] .contracts-door-name {
  font-size: 12px;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-revoke-wrap {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
[${CONTRACTS_ROUTE_REVOKE_ATTR}],
[${CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR}],
[${CONTRACTS_ROUTE_REVOKE_CANCEL_ATTR}] {
  box-sizing: border-box;
  min-height: 36px;
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: none;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_REVOKE_ATTR}],
[${CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR}] {
  color: var(--danger, #b3261e);
  border-color: var(--danger, #b3261e);
}
[${CONTRACTS_ROUTE_REVOKE_ATTR}][disabled],
[${CONTRACTS_ROUTE_REVOKE_ATTR}][aria-disabled="true"] {
  opacity: 0.6;
  cursor: default;
}
[${CONTRACTS_ROUTE_DETAIL_ATTR}] .contracts-revoke-prompt {
  font-size: 12px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_HEAD_ERROR_ATTR}] {
  min-width: 0;
  max-width: 100%;
  flex-basis: 100%;
  margin: 0;
  font-size: 12px;
  color: var(--danger, #b3261e);
  overflow-wrap: anywhere;
}

/* ── New-contract flow ──────────────────────────────────────────── */
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-new-wrap {
  display: grid;
  min-width: 0;
  max-width: 100%;
  gap: 8px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-workspace > [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] { margin-bottom: 12px; }
[${CONTRACTS_ROUTE_NEW_BUTTON_ATTR}] {
  box-sizing: border-box;
  justify-self: start;
  min-height: 44px;
  appearance: none;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: none;
  color: var(--accent);
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_NEW_BUTTON_ATTR}]:hover {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
[${CONTRACTS_ROUTE_NEW_FORM_ATTR}] {
  box-sizing: border-box;
  display: grid;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-subtle);
}
[${CONTRACTS_ROUTE_NEW_FORM_ATTR}] > * {
  min-width: 0;
  max-width: 100%;
}
.contracts-new-heading,
.contracts-new-period-label { display: none; }
.contracts-new-limits { display: grid; gap: 10px; }
.contracts-new-use-limit { display: grid; gap: 4px; }
[${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-field {
  display: grid;
  min-width: 0;
  max-width: 100%;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_NEW_FORM_ATTR}] input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  font: inherit;
  font-size: 13px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
}
[${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-doors {
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: 8px;
}
[${CONTRACTS_ROUTE_NEW_DOOR_ATTR}] {
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--muted);
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_NEW_DOOR_ATTR}][data-checked="true"] {
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
[${CONTRACTS_ROUTE_NEW_SUBMIT_ATTR}] {
  justify-self: start;
  appearance: none;
  border: none;
  border-radius: 8px;
  background: var(--accent);
  color: var(--accent-fg, #fff);
  padding: 8px 16px;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_NEW_SUBMIT_ATTR}]:disabled {
  opacity: 0.6;
  cursor: default;
}
[${CONTRACTS_ROUTE_NEW_ERROR_ATTR}] {
  min-width: 0;
  max-width: 100%;
  margin: 0;
  font-size: 12px;
  color: var(--danger, #b3261e);
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_NEW_ERROR_ATTR}]:empty {
  display: none;
}
@media ${CONTRACTS_PREVIEW_MEDIA} {
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-workspace > [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] {
    grid-area: 1 / 2;
    align-content: start;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    margin: 0;
    gap: 8px;
    padding: 16px;
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
  }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-heading {
    display: block;
    margin: 0;
    font-size: 17px;
    font-weight: 650;
  }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-period-label { display: block; }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-limits {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr);
    align-items: end;
    gap: 12px;
  }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] .contracts-new-use-limit { display: contents; }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] :is(input, select) {
    min-width: 0;
    height: 40px;
  }
  [${CONTRACTS_ROUTE_NEW_FORM_ATTR}] :is([${CONTRACTS_ROUTE_NEW_DOOR_ATTR}], [${CONTRACTS_ROUTE_NEW_SUBMIT_ATTR}]) { min-height: 36px; }
}

/* ── Connect tab ────────────────────────────────────────────────── */
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] [data-recued-permissions-panel],
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] [data-recued-permissions-panel] > * {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] [data-recued-permissions-panel] :is(
  input, select, textarea
) {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
}
[${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] .contracts-snippet-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
[${CONTRACTS_ROUTE_SNIPPET_ATTR}] {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  background: var(--surface-subtle);
}
[${CONTRACTS_ROUTE_SNIPPET_ATTR}] .contracts-snippet-label {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 650;
  color: var(--muted);
}
[${CONTRACTS_ROUTE_SNIPPET_ATTR}] pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.45;
  color: var(--fg);
}
[${CONTRACTS_ROUTE_SNIPPET_ATTR}] .contracts-snippet-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted);
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_SNIPPET_ATTR}] .contracts-snippet-note code {
  font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  color: var(--fg);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
[${CONTRACTS_ROUTE_UNAVAILABLE_ATTR}] {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--surface-subtle);
  font-size: 13px;
  color: var(--muted);
}

@media (max-width: 720px) {
  [${CONTRACTS_ROUTE_CONNECT_HOST_ATTR}] .contracts-snippet-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
`;

const CONTRACTS_INVENTORY_WORKSPACE_STYLES = `
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-list-actions:empty,
[${CONTRACTS_ROUTE_HOST_ATTR}]:has([${CONTRACTS_ROUTE_RULES_ATTR}][open]) .contracts-list-actions,
[${CONTRACTS_ROUTE_BODY_ATTR}]:has(> [${CONTRACTS_ROUTE_RULES_ATTR}][open]) > :not([${CONTRACTS_ROUTE_RULES_ATTR}]),
[${CONTRACTS_ROUTE_RULES_ATTR}]:not([open]),
[${CONTRACTS_ROUTE_RULES_ATTR}] > summary,
[${CONTRACTS_ROUTE_HOST_ATTR}] [${CONTRACTS_GLOBAL_APPROVALS_ATTR}] .contracts-inventory-workspace-head {
  display: none;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-inventory-action:not([hidden]) {
  box-sizing: border-box;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 9px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] [${CONTRACTS_APPROVALS_OPEN_ATTR}] { display: none; }
.contracts-inventory-action:hover:not(:disabled) { background: var(--surface-subtle); }
.contracts-inventory-action:disabled { opacity: 0.6; cursor: default; }
.contracts-inventory-action:focus-visible, .contracts-inventory-workspace-head h2:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-inventory-workspace-head {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  padding: 4px 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg, var(--surface));
}
.contracts-inventory-workspace-head h2 { margin: 0; font-size: 17px; font-weight: 650; }
[${CONTRACTS_ROUTE_RULES_ATTR}] > .contracts-section-copy { max-width: 78ch; margin: 12px 0 16px; }
@media ${CONTRACTS_PREVIEW_MEDIA} {
  [${CONTRACTS_ROUTE_HOST_ATTR}] [${CONTRACTS_APPROVALS_OPEN_ATTR}]:not([hidden]) {
    display: inline-flex;
    align-items: center;
  }
  [${CONTRACTS_ROUTE_HOST_ATTR}] .contracts-inventory-action:not([hidden]) { min-height: 36px; }
  [${CONTRACTS_ROUTE_HOST_ATTR}]:has([${CONTRACTS_GLOBAL_APPROVALS_ATTR}][${CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR}]) .contracts-list-actions,
  [${CONTRACTS_ROUTE_BODY_ATTR}]:has(> [${CONTRACTS_GLOBAL_APPROVALS_ATTR}][${CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR}]) > :not([${CONTRACTS_GLOBAL_APPROVALS_ATTR}]),
  [${CONTRACTS_GLOBAL_APPROVALS_ATTR}]:not([${CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR}]),
  [${CONTRACTS_GLOBAL_APPROVALS_ATTR}] [${CALLER_PREAPPROVAL_PANEL_ATTR}] > h2 { display: none; }
  [${CONTRACTS_ROUTE_HOST_ATTR}] [${CONTRACTS_GLOBAL_APPROVALS_ATTR}] .contracts-inventory-workspace-head { display: flex; }
  [${CONTRACTS_GLOBAL_APPROVALS_ATTR}] [${CALLER_PREAPPROVAL_PANEL_ATTR}] { padding-block: 12px; }
  [${CONTRACTS_GLOBAL_APPROVALS_ATTR}] [${CALLER_PREAPPROVAL_PANEL_ATTR}] > .cpa-copy { max-width: 78ch; }
  [${CONTRACTS_ROUTE_RULES_ATTR}] .perm-layout:has([${PERMISSIONS_CREATE_FORM_ATTR}]) {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    align-items: start;
    gap: 16px;
  }
  [${CONTRACTS_ROUTE_RULES_ATTR}] [${PERMISSIONS_CREATE_FORM_ATTR}] {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 12px;
    margin: 0;
    padding: 14px;
  }
  [${CONTRACTS_ROUTE_RULES_ATTR}] [${PERMISSIONS_CREATE_FORM_ATTR}] > * {
    grid-column: 1 / -1;
    min-width: 0;
  }
  [${CONTRACTS_ROUTE_RULES_ATTR}] .perm-create-field:has(:is(
    [${PERMISSIONS_CREATE_INGREDIENT_ATTR}], [${PERMISSIONS_CREATE_OPERATION_ATTR}],
    [${PERMISSIONS_CREATE_APPROVAL_ATTR}], [${PERMISSIONS_CREATE_MAXRISK_ATTR}]
  )) { grid-column: auto; align-self: end; }
  [${CONTRACTS_ROUTE_RULES_ATTR}] [${PERMISSIONS_CREATE_SAVE_ATTR}] { justify-self: start; }
  [${CONTRACTS_ROUTE_RULES_ATTR}] .perm-inventory {
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius, 9px);
    background: var(--surface);
    overflow-wrap: anywhere;
  }
  [${CONTRACTS_ROUTE_RULES_ATTR}] .perm-inventory-heading {
    display: block;
    margin: 0;
    font-size: 13px;
    font-weight: 650;
  }
  [${CONTRACTS_ROUTE_RULES_ATTR}] [${PERMISSIONS_OVERRIDE_CARD_ATTR}]:last-child { margin-bottom: 0; }
  [${CONTRACTS_ROUTE_RULES_ATTR}] .perm-facet { white-space: normal; }
}
`;

export const CONTRACTS_ROUTE_STYLES = [
  PRIMITIVE_STYLES,
  SUGGESTED_RULES_PANEL_STYLES,
  WRITE_RULES_PANEL_STYLES,
  // D-402 slice F4d — the recipes your chats and AI apps run without asking.
  CALLER_PREAPPROVAL_PANEL_STYLES,
  APPROVAL_AHEAD_STYLES,
  SIGN_IN_MAIL_STYLES,
  APP_CALLS_STYLES,
  CHAIN_RULES_PANEL_STYLES,
  // D-410 slice 7, part 3 — what the owner's AI automations have learned.
  AI_AUTOMATION_LEARNED_STYLES,
  CONTRACT_GRANTS_PANEL_STYLES,
  CONTRACTS_ROUTE_CHROME_STYLES,
  // The list page mounts the rules editor and the Connect tab the key panel.
  // Bundle their scoped CSS here so a cold Contracts deep link does not render
  // either as native controls in one collapsed line.
  PERMISSIONS_PANEL_STYLES,
  CONTRACTS_INVENTORY_WORKSPACE_STYLES,
  CONTRACT_KEY_PANEL_STYLES,
  CONTRACTS_DETAIL_STYLES,
].join('\n');

// ════════════════════════════════════════════════════════════════
// Options + handle
// ════════════════════════════════════════════════════════════════

const CONTRACTS_LIST_PANEL_ID = 'recued-contracts-list-panel';
const listTabId = (tab: ContractsListTab): string =>
  `recued-contracts-list-tab-${tab}`;

// Category navigation remounts this route through the shell hash. Carry only
// the user-activated category across that short boundary so the replacement
// tab owns focus; direct deep links still land without stealing it.
const pendingListTabFocusByDocument = new WeakMap<
  Document,
  ContractsListTab
>();

export interface BootstrapContractsRouteOptions {
  root: HTMLElement;
  permissionWorkbenchCall?: Conn<ServerRpcRegistry>;
  beginPermissionWork?(): () => void;
  document?: Document;
  serverUrl: string;
  /** Preferred complete route selection. Positional options remain for narrow
   * mounts and compatibility tests; production passes this parsed address. */
  initialAddress?: ContractsAddress;
  /** Shell-cache alignment after successful in-page preview/tab writes. */
  onHashSync?: (hash: string) => void;
  /** Deep-link segment — the selected contract id (`#contracts/<id>`). When
   *  set and it resolves to a known contract, the route opens that contract's
   *  DETAIL; otherwise it shows the LIST. */
  initialContractId?: string;
  /** Deep-link segment 1 — the selected DETAIL tab (`#contracts/<id>/<tab>`).
   *  Seeds the initial active tab when it is valid for the opened contract;
   *  otherwise the first tab is used. Tab clicks update the durable address in
   *  place; the new-contract flow lands on `connect`. */
  initialContractTab?: string;
  /** Addressable LIST tab (`#contracts/view/<tab>`). Bare `#contracts` defaults
   *  to Built-in. Ignored when `initialContractId` resolves to a detail. */
  initialListTab?: ContractsListTab;
  /** Navigation seam — sets the shell hash to drive a same-surface re-mount
   *  (the new-contract flow navigates to the fresh contract's DETAIL). Defaults
   *  to assigning `globalThis.location.hash`; tests inject a capturing fake. */
  navigate?: (hash: string) => void;
  // ── caller seams (kept across deltas; most wire in via deltas 2-4) ──
  permissionsListOverridesCaller?: PermissionsListOverridesCaller;
  permissionsDeleteOverrideCaller?: PermissionsDeleteOverrideCaller;
  permissionsUpsertOverrideCaller?: PermissionsUpsertOverrideCaller;
  permissionsListCatalogOperationsCaller?: PermissionsListCatalogOperationsCaller;
  /** D-327 — an agreement's key: list (filtered to the agreement), create, turn
   *  off. The Connect tab's key panel mounts only when all three are wired. */
  permissionsListInboundTokensCaller?: ContractKeyListCaller;
  permissionsIssueInboundTokenCaller?: ContractKeyIssueCaller;
  permissionsRevokeInboundTokenCaller?: ContractKeyRevokeCaller;
  permissionsMintContractCaller?: PermissionsMintContractCaller;
  permissionsListContractsCaller?: PermissionsListContractsCaller;
  contractsListCaller?: ContractsListCaller;
  contractsRevokeCaller?: ContractsRevokeCaller;
  /** D-177 N.13 — the staged-trust suggestion surface; all three gate the
   *  list-view "Proposals" area (the panel renders nothing visible when there
   *  are no open suggestions). */
  suggestionsListCaller?: SuggestionsListCaller;
  suggestionsAcceptCaller?: SuggestionsAcceptCaller;
  suggestionsDismissCaller?: SuggestionsDismissCaller;
  standingTasks?: Omit<StandingTasksOptions, 'host' | 'subscribe'>;
  /** D-329 §3.4 — the write rules an AI's approvals teach: suggestions and live rules. */
  writeRules?: Omit<WriteRulesPanelCallers, 'listContracts'>;
  /** D-348 — the chains the owner's approvals teach: a request they repeat, and its rule. */
  chainRules?: ChainRulesPanelCallers;
  /** D-410 slice 7, part 3 — what each AI automation has learned (`ai_automation.learned.list`), and End rule
   *  (`.end`), listed beside the chains' rules (§17.1; ruling 24). Hidden while there are none. */
  aiAutomationLearned?: {
    readonly list: (request: AiAutomationLearnedRequest) => Promise<AiAutomationLearnedList>;
    readonly end: (request: AiAutomationLearnedEndRequest) => Promise<AiAutomationLearnedEnd>;
  };
  /** D-402 slice F4d (§7.9) — what your chats and AI apps run without asking, and ending it: listed on
   *  the list page, and on an AI app's page for that app. */
  callerPreapprovals?: CallerPreapprovalPanelCallers;
  /** D-420 §10 — "Always" for the recipes turned on for a contract, before anyone has run them: asked in its Recipes tab. */
  approvalAhead?: ApprovalAheadCallers;
  /** D-423 — what an app's contract says about emails that bring sign-in codes and password links. */
  signInMail?: SignInMailCallers;
  /** What an app did lately under its contract, its lookups too (`collection.contract.calls`). */
  appCalls?: AppCallsCaller;
  /** D-177 rule 5 — the scoped-grant proposal surface (same all-three gate). */
  scopedSuggestionsListCaller?: ScopedSuggestionsListCaller;
  scopedSuggestionsAcceptCaller?: ScopedSuggestionsAcceptCaller;
  scopedSuggestionsDismissCaller?: ScopedSuggestionsDismissCaller;
  grantReadCaller?: GrantReadCaller;
  grantReadByEntryCaller?: GrantReadByEntryCaller;
  grantWriteCaller?: GrantWriteCaller;
  grantListContractsCaller?: GrantContractsCaller;
  grantCatalogOperationsCaller?: GrantCatalogOperationsCaller;
  /** D-247 D11 — `contract.recipeOpUsage`, both halves of the op row's evidence.
   *  Absent ⇒ the row renders without the line, never with a zero. */
  grantRecipeOpUsageCaller?: GrantRecipeOpUsageCaller;
  /** D-247 — `recipe.list`, the recipe half of the grant universe. */
  grantRecipeListCaller?: GrantRecipeListCaller;
  grantRegistryDescribeCaller?: GrantRegistryDescribeCaller;
  grantSetDoorTypesCaller?: GrantSetDoorTypesCaller;
  grantSetReadSpheresCaller?: (args: { contract_id: string; read_spheres: import('@recued/contracts').Sphere[] | null }) => Promise<import('@recued/contracts').ContractDefinitionView>;
  /** D-327 — `collection.contract.setLimits`: an agreement's use limit and
   *  expiry, edited in place (its id, grants, doors and key all survive). */
  grantSetLimitsCaller?: (args: SetContractLimitsRequest) => Promise<ContractDefinitionView>;
  /** `cli.reachability.{list,set}` — route CLI ops in the Ops grant panel to the
   *  cli_reachability allowlist (their real authority), not contract_grant. */
  grantCliReachabilityListCaller?: GrantCliReachabilityListCaller;
  grantCliReachabilitySetCaller?: GrantCliReachabilitySetCaller;
  /** Trailing debounce for the contract-detail Ops type-along filter. */
  operationFilterDebounceMs?: number;
  runsListCaller?: RunsListCaller;
  now?: () => number;
  subscribe?: BroadcastSubscriber['on'];
}

/** A list/detail row. Owner is synthesized client-side; every other row maps
 *  from a stored contract definition. */
export interface ContractRowVM {
  readonly contract_id: string;
  readonly display_name: string;
  readonly is_self: boolean;
  readonly lifecycle_state: ContractLifecycleState;
  readonly grant_kind?: ContractGrantKind;
  readonly expiry_at?: number;
  readonly max_uses?: number;
  readonly uses_remaining?: number;
  /** How often `max_uses` refills. Absent ⇒ `'total'`. */
  readonly use_period?: UsageCapPeriod;
  /** Level-1 door types this contract backs. Absent / empty = wildcard
   *  (backs all). Drives the header door toggle (L1). Absent on self (not a
   *  door). */
  readonly door_types?: ReadonlyArray<DoorType>;
  readonly read_spheres?: ReadonlyArray<import('@recued/contracts').Sphere>;
  /** D-327 — `'contract'` when this agreement is its key's whole authority:
   *  its key is created on its Connect tab, its grants start off, and it has a
   *  Recipes tab. Absent on every older agreement. */
  readonly key_authority?: KeyAuthority;
}

export type ContractsViewMode = 'loading' | 'list' | 'detail';

export interface ContractsRoute {
  getRunPageContext(): RunPageContext | null;
  /** Current rows (self first), after the initial load settles. */
  getContracts(): ReadonlyArray<ContractRowVM>;
  /** The rendered view mode after the initial load. */
  getViewMode(): ContractsViewMode;
  /** Selected contract id when in DETAIL, else null. */
  getSelectedContractId(): string | null;
  /** The active DETAIL tab id, else null. */
  getActiveTab(): string | null;
  /** The active inventory tab in LIST mode. */
  getListTab(): ContractsListTab;
  navigateDeepLinkAfterLeave(hash: string): boolean;
  /** D-327 — the key panel mounted in the open DETAIL's Connect tab, or null
   *  (a built-in/template detail, or the key callers aren't wired). It is built
   *  once per ordinary contract DETAIL and kept alive across tabs so a
   *  just-created key survives a round-trip to Ops/Entities. */
  contractKeyPanel(): ContractKeyPanelMount | null;
  /** D-327 — the rules for every agreement (the override editor), mounted on
   *  the list page, or null (detail view, or its callers aren't wired). */
  rulesPanel(): PermissionsPanelMount | null;
  /** The single-contract grant view mounted for the open DETAIL's Ops/Entities
   *  tabs, or null (no DETAIL open / the grant callers aren't wired). Built once
   *  per DETAIL and shared by both tabs (kept alive across tab switches). */
  contractGrantsPanel(): ContractGrantsPanelMount | null;
  suggestedRulesPanel(): SuggestedRulesPanelMount | null;
  scopedGrantPanel(): ScopedGrantPanelMount | null;
  /** Resolves after the initial contract load + first render. */
  whenLoaded(): Promise<void>;
  /** True while any route-local or child-panel contract write is unresolved. */
  hasInFlightWork(): boolean;
  /** Contextual shell guard for contract writes that cannot be recalled. */
  inFlightWorkPrompt(): string | null;
  getRecoveryContextFreshness(): 'current' | 'unavailable';
  /** Re-read the privacy-safe inventory landing without reconstructing a
   * contract detail that was deliberately withheld during recovery. */
  retryRecoveryContext?(): Promise<void>;
  dispose(): void;
}

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

// "Self (you)", as a pack's Access tab names the same row (the owner's ruling, 2026-11-08: the
// more used of the two labels; this row read "Owner (you)" and the badge beside it "Self").
const SELF_ROW: ContractRowVM = {
  contract_id: OWNER_CONTRACT_ID,
  display_name: 'Self (you)',
  is_self: true,
  lifecycle_state: 'active',
};

const findContractOnPage = (
  rows: readonly ContractRowVM[],
  tab: ContractsListTab,
  contractId: string | null,
): ContractRowVM | undefined => tab === 'built-in' && contractId === OWNER_CONTRACT_ID
  ? SELF_ROW
  : rows.find((row) => row.contract_id === contractId);

const toRowVM = (c: ContractDefinitionView): ContractRowVM => ({
  contract_id: c.contract_id,
  display_name: c.display_name,
  is_self: false,
  lifecycle_state: c.lifecycle_state,
  ...(c.grant_kind !== undefined ? { grant_kind: c.grant_kind } : {}),
  ...(c.expiry_at !== undefined ? { expiry_at: c.expiry_at } : {}),
  ...(c.max_uses !== undefined ? { max_uses: c.max_uses } : {}),
  ...(c.uses_remaining !== undefined ? { uses_remaining: c.uses_remaining } : {}),
  // ⚠ Named explicitly: this mapper rebuilds the row field-by-field, so a field
  //   the server sends is invisible to the view unless it appears here too.
  ...(c.use_period !== undefined ? { use_period: c.use_period } : {}),
  ...(c.door_types !== undefined ? { door_types: c.door_types } : {}),
  ...(c.read_spheres !== undefined ? { read_spheres: c.read_spheres } : {}),
  ...(c.key_authority !== undefined ? { key_authority: c.key_authority } : {}),
});

// ── Level-1 door-type math (a door backs a subset of DOOR_TYPES; absent/empty
//    = wildcard "backs all"). Salvaged from the global grant-matrix panel so it
//    retires cleanly in delta 4. ──
//
// D-207 slice 1c — this math never runs over DOOR_TYPES (it ran over AUTHORABLE_DOOR_TYPES
// then, and runs over the narrower SHOWN_DOOR_TYPES below now). The two
// diverged when D-207 added `reception`: DOOR_TYPES is what a contract may BACK, and
// AUTHORABLE_DOOR_TYPES is what a HUMAN may hand-author. A reception door is not
// hand-authored — the server MINTS it from a recipe's derived capability when the owner
// binds a pair, which is the entire consent flow. It has no business in a toggle grid.
//
// The toggle grid already renders only the authorable types (below). Leaving the MATH on
// DOOR_TYPES was the half of the change that did not land, and it was not cosmetic: a
// wildcard door expanded to all four, so unticking one type wrote back an explicit list
// with `reception` in it — a human idly narrowing an MCP door would have hand-granted the
// anonymous public a door type they were never shown.
//
// ⚠ AND IT RUNS OVER THE TYPES THIS PAGE SHOWS, which is narrower again: `mcp_chat` is
// authorable but has no transport. Nothing on the server lets an outside AI talk to the
// owner's Chat yet (`customer-surface-usage.ts` calls that transport future work), and no
// dispatch reads the door type, so a box for it changed nothing. The math has to agree
// with the boxes, or unticking one shown box would silently write back a hidden one.
// Add `mcp_chat` here again when its door exists.
const SHOWN_DOOR_TYPES: ReadonlyArray<DoorType> = ['mcp', 'llm_gateway'];

const doorTypeBacked = (
  doorTypes: ReadonlyArray<DoorType> | undefined,
  doorType: DoorType,
): boolean =>
  doorTypes === undefined || doorTypes.length === 0 || doorTypes.includes(doorType);

const backedDoorTypes = (
  doorTypes: ReadonlyArray<DoorType> | undefined,
): DoorType[] => SHOWN_DOOR_TYPES.filter((t) => doorTypeBacked(doorTypes, t));

/** The explicit `door_types` to WRITE when toggling `doorType`, or `null` when
 *  the toggle would leave the door backing NOTHING (invalid — a door must back
 *  ≥1 type, and `[]` already means wildcard). "Backs all" normalizes to `[]`
 *  (matching mint); a strict subset is sent verbatim in SHOWN_DOOR_TYPES order. */
const nextDoorTypes = (
  doorTypes: ReadonlyArray<DoorType> | undefined,
  doorType: DoorType,
): ReadonlyArray<DoorType> | null => {
  const backed = new Set(backedDoorTypes(doorTypes));
  if (backed.has(doorType)) backed.delete(doorType);
  else backed.add(doorType);
  if (backed.size === 0) return null;
  if (backed.size === SHOWN_DOOR_TYPES.length) return [];
  return SHOWN_DOOR_TYPES.filter((t) => backed.has(t));
};

/** Why the last ticked door box cannot be unticked. Shown under the boxes and
 *  as the box's tooltip, because a greyed-out tick with no reason reads as a
 *  third state of the box rather than a locked one. */
const LAST_DOOR_LOCKED_HINT =
  'One way in has to stay on. To stop this contract, use Revoke.';

const formatDateTime = (ts: number): string =>
  formatClientDateTime(ts, { invalidText: String(ts) });

/** Epoch-ms → the local `YYYY-MM-DDTHH:mm` a `datetime-local` input holds, so
 *  the limits editor opens on the agreement's current expiry. */
const toDateTimeLocalValue = (ms: number): string => {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
};

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

const lifecycleLabel = (state: ContractLifecycleState): string =>
  state.charAt(0).toUpperCase() + state.slice(1);

const isCustomerTemplateRow = (row: ContractRowVM): boolean =>
  row.grant_kind === 'customer_template';

const listTabRoute = (tab: ContractsListTab): string =>
  contractsListAddress(tab).hash;

/** D-209 Task 3 — a DERIVED anonymous door (reception intake-form bind /
 *  webhook enrollment), via the contracts-owned partition
 *  ({@link derivedDoorType} classifies on EXPLICIT `door_types` membership —
 *  proof of a mint; a wildcard ordinary contract must NOT classify as public).
 *  Self/template take precedence: those identities own their badge, tabs and
 *  copy even if a row ever carried a derived door type (unreachable today —
 *  defensive consistency with `appendBadgeAndPill`/`tabsFor`). */
const anonymousDoorType = (row: ContractRowVM): DerivedDoorType | null =>
  row.is_self || isCustomerTemplateRow(row)
    ? null
    : derivedDoorType(row.door_types);

const listTabForRow = (row: ContractRowVM): ContractsListTab =>
  row.is_self || anonymousDoorType(row) !== null
    ? 'built-in'
    : isCustomerTemplateRow(row)
      ? 'customer'
      : 'others';

/** Badge + meta copy per derived door type. `Record<DerivedDoorType, …>` is
 *  the exhaustiveness pin: a future third derived door type fails compilation
 *  here instead of silently rendering as the wrong door class. */
const DERIVED_DOOR_BADGES: Record<DerivedDoorType, string> = {
  reception: 'Public form',
  webhook: 'Webhook',
};
const DERIVED_DOOR_META: Record<DerivedDoorType, string> = {
  reception: 'Runs its Recipe for people filling in your form · only what you allow',
  webhook: 'Runs its Recipe when a service sends something · only what you allow',
};

/** One-line "limits" summary for the row meta + detail header. */
const limitsSummary = (row: ContractRowVM): string => {
  if (row.is_self) return 'Always allowed. It never runs out, and there is no limit';
  if (isCustomerTemplateRow(row)) {
    return 'A customer template. It is copied when you give someone access';
  }
  // A derived door has no uses/expiry knobs — what bounds it is the recipe it
  // was derived from and the granted op closure. Saying "unlimited uses · no
  // expiry" here would be true and misleading at once. If a door row ever DID
  // carry a cap/expiry, hiding it would be the worse lie — fall through and
  // append the real limits after the door copy.
  const doorType = anonymousDoorType(row);
  if (doorType !== null && row.max_uses === undefined && row.expiry_at === undefined) {
    return DERIVED_DOOR_META[doorType];
  }
  const parts: string[] = doorType !== null ? [DERIVED_DOOR_META[doorType]] : [];
  if (row.max_uses !== undefined) {
    const remaining = row.uses_remaining ?? row.max_uses;
    // ⛔ THE WINDOW BELONGS IN THE SENTENCE. "3 of 5 uses left" is the same
    //   string for "forever" and "until midnight"; it read as a lifetime total
    //   only because that was the one kind there was.
    parts.push([
      String(remaining), 'of', String(row.max_uses), 'uses left',
    ].join(' ') + USAGE_CAP_PERIOD_REMAINING_SUFFIX[contractUsePeriod(row)]);
  } else {
    parts.push('as many times as you like');
  }
  parts.push(
    row.expiry_at !== undefined
      ? ['expires', formatDateTime(row.expiry_at)].join(' ')
      : 'no expiry',
  );
  return parts.join(' · ');
};

interface TabSpec {
  readonly id: string;
  readonly label: string;
}

// A derived anonymous door has no inbound token — its "connection" is the
// public form / vendor endpoint it was minted for — so the Connect tab (MCP
// link + one-time access code) would be meaningless and misleading on it.
// Its Ops/Records tabs ARE the grantable-rows surface (D-207 §5.2).
/** An AI app's contract: not your own chat's, not a customer template, not a derived door. */
const isAppContractRow = (row: ContractRowVM): boolean =>
  !(row.is_self || isCustomerTemplateRow(row) || anonymousDoorType(row) !== null);

const tabsFor = (row: ContractRowVM): ReadonlyArray<TabSpec> =>
  !isAppContractRow(row)
    ? [
        { id: 'ops', label: 'Actions' },
        { id: 'entities', label: 'Records' },
        // ⛔ D-247 — RECIPES IS OWNER-ONLY, and that is not a UI preference. The
        // `recipe.*` axis is owner-scoped: a DOOR's recipe authority is its
        // INBOUND TOKEN (`inboundTokenAuthorize` → `allowed_tools`, D-232
        // § 20.19), and a derived reception/webhook door has no recipe grant at
        // all. A switch here on a door would write a row nothing reads — a
        // control that does nothing, which is worse than an absent one.
        // ⚠ `is_self` is not the only member of this branch (customer templates
        // and anonymous doors share it), so the tab is filtered again below.
        ...(row.is_self ? [{ id: 'recipes', label: 'Recipes' }] : []),
      ]
    : [
        { id: 'connect', label: 'Connect' },
        { id: 'ops', label: 'Actions' },
        { id: 'entities', label: 'Records' },
        // D-327 — an agreement that is its key's whole authority answers its
        // key's recipe access from these rows (its key's tool list is read from
        // the agreement), so the switches here are read. An older agreement's
        // key keeps its own checklist, where the D-247 note above still holds.
        ...(isKeyAuthorityContract(row) ? [{ id: 'recipes', label: 'Recipes' }] : []),
      ];

const tabPlaceholder = (id: string): string => {
  switch (id) {
    case 'connect':
      return 'The link, a one-off code, and how to set it up.';
    case 'ops':
      return 'What it may do, grouped by Pack.';
    case 'entities':
      return 'Which of your things it may read.';
    case 'recipes':
      return 'Which Recipes the AI can find and run. One that changes something asks you first.';
    default:
      return '';
  }
};

const makeEl = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const appendBadgeAndPill = (
  doc: Document,
  host: HTMLElement,
  row: ContractRowVM,
  showContractBadge = true,
): void => {
  const doorType = anonymousDoorType(row);
  const [badgeKind, badgeLabel] = row.is_self
    ? ['self', 'Self']
    : isCustomerTemplateRow(row)
      ? ['template', 'Template']
      : doorType !== null
        ? ['door', DERIVED_DOOR_BADGES[doorType]]
        : ['contract', 'Contract'];
  if (showContractBadge || badgeKind !== 'contract') {
    const badge = makeEl(doc, 'span', undefined, badgeLabel);
    badge.setAttribute(CONTRACTS_ROUTE_BADGE_ATTR, '');
    badge.setAttribute('data-kind', badgeKind);
    host.appendChild(badge);
  }
  appendLifecyclePill(doc, host, row);
};

const appendLifecyclePill = (doc: Document, host: HTMLElement, row: ContractRowVM): void => {
  const pill = makeEl(
    doc,
    'span',
    undefined,
    lifecycleLabel(row.lifecycle_state),
  );
  pill.setAttribute(CONTRACTS_ROUTE_PILL_ATTR, '');
  pill.setAttribute('data-state', row.lifecycle_state);
  host.appendChild(pill);
};

/** One how-to-connect snippet card in a contract's Connect tab. */
const appendSnippet = (
  doc: Document,
  host: HTMLElement,
  snippet: McpClientSnippet,
): HTMLElement => {
  const card = doc.createElement('section');
  card.setAttribute(CONTRACTS_ROUTE_SNIPPET_ATTR, snippet.id);
  const label = makeEl(doc, 'h3', 'contracts-snippet-label', snippet.label);
  card.appendChild(label);
  const pre = doc.createElement('pre');
  pre.textContent = snippet.body;
  card.appendChild(pre);
  for (const note of snippet.notes ?? []) card.appendChild(snippetNote(doc, 'contracts-snippet-note', note));
  host.appendChild(card);
  return card;
};

/** One line under a snippet: its text, then any command or config as code. */
export const snippetNote = (doc: Document, className: string, note: McpClientSnippetNote): HTMLElement => {
  // The space before the code rides on the text: no text nodes, which the
  // route's test documents do not make.
  const line = makeEl(doc, 'p', className, note.code === undefined ? note.text : `${note.text} `);
  if (note.code !== undefined) {
    const code = doc.createElement('code');
    code.textContent = note.code;
    line.appendChild(code);
  }
  return line;
};

const DOOR_TYPE_LABELS: Record<DoorType, string> = {
  mcp: 'MCP tools',
  mcp_chat: 'MCP chat',
  llm_gateway: 'The AI door',
  // D-207 — present for exhaustiveness; a reception door is DERIVED from a
  // (form, recipe) bind and never appears in the hand-authoring list.
  reception: 'Reception, your public form',
  // D-209 #1 — same: a webhook door is DERIVED at enrollment, never authored,
  // and (D-171 decision 8) not a row in the owner-facing door list either.
  webhook: 'A service telling your server things',
};

const clearChildren = (node: HTMLElement): void => {
  while (node.firstChild !== null) node.removeChild(node.firstChild);
};

const isModifiedClick = (event: MouseEvent | undefined): boolean =>
  event !== undefined && ((typeof event.button === 'number' && event.button !== 0)
    || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);

interface NewContractEditor {
  pending(): boolean;
  dismissForPreview(): boolean;
}

interface ContractListReturn {
  contractId: string;
  tab: ContractsListTab;
  listHash: string;
  key: string | null;
  rosterScroll: ListScrollPosition | undefined;
  pageScroll: ListScrollPosition;
  rows: readonly ContractRowVM[];
  cursor: string | undefined;
  previousCursors: Array<string | undefined>;
  nextCursor: string | null;
  total: number;
  loadError: string | null;
}

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const bootstrapContractsRoute = (
  opts: BootstrapContractsRouteOptions,
): ContractsRoute => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapContractsRoute: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (
    doc.head.querySelector(`style[${CONTRACTS_ROUTE_STYLES_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(CONTRACTS_ROUTE_STYLES_MARKER, '');
    style.textContent = CONTRACTS_ROUTE_STYLES;
    doc.head.appendChild(style);
  }

  const routeRoot = doc.createElement('div');
  routeRoot.setAttribute(CONTRACTS_ROUTE_HOST_ATTR, '');

  const header = makeEl(doc, 'header', 'contracts-header');
  const heading = makeEl(doc, 'h1', 'contracts-title', 'Contracts');
  heading.setAttribute(CONTRACTS_ROUTE_HEADING_ATTR, '');
  header.appendChild(heading);
  const inventoryActions = makeEl(doc, 'div', 'contracts-list-actions');
  header.appendChild(inventoryActions);
  routeRoot.appendChild(header);

  const body = doc.createElement('div');
  body.setAttribute(CONTRACTS_ROUTE_BODY_ATTR, '');
  routeRoot.appendChild(body);

  opts.root.appendChild(routeRoot);

  const navigate =
    opts.navigate
    ?? ((hash: string): void => {
      const loc = (globalThis as { location?: { hash: string } }).location;
      if (loc !== undefined) loc.hash = hash;
    });

  // D-327 — the Connect tab's key panel (create / show once / turn off) mounts
  // only when the three key callers are wired. Absent ⇒ the Connect tab shows
  // the snippets + an "unavailable" note.
  const canMountContractCredential =
    opts.permissionsListInboundTokensCaller !== undefined
    && opts.permissionsIssueInboundTokenCaller !== undefined
    && opts.permissionsRevokeInboundTokenCaller !== undefined;

  // ── mutable state (settles after the one load) ──
  const initialContractId = opts.initialAddress?.kind === 'detail'
    ? opts.initialAddress.contractId
    : opts.initialContractId;
  const initialContractTab = opts.initialAddress?.kind === 'detail'
    ? opts.initialAddress.tab ?? undefined
    : opts.initialContractTab;
  const initialListTab = opts.initialAddress?.kind === 'list'
    ? opts.initialAddress.tab
    : opts.initialListTab ?? 'built-in';
  let disposed = false;
  let activeListTab: ContractsListTab = initialListTab;
  let rows: ReadonlyArray<ContractRowVM> = [];
  let viewMode: ContractsViewMode = 'loading';
  let selectedContractId: string | null = null;
  let activeTab: string | null = null;
  const view = doc.defaultView;
  const previewMedia = view?.matchMedia?.(CONTRACTS_PREVIEW_MEDIA);
  const canPreview = () => previewMedia?.matches === true;
  let previewedContractId: string | null = null;
  let listReturn: ContractListReturn | null = null;
  let closingDetail = false;
  const contractsHistory = createHierarchicalHistory({
    initial: initialContractId === undefined
      ? contractsListAddress(activeListTab)
      : unparentedContractDetailAddress(initialContractId, initialContractTab),
    history: () => view?.history,
    onCommit: (address) => opts.onHashSync?.(address.hash),
  });
  let loadErrorMessage: string | null = null;
  let currentListCursor: string | undefined;
  let previousListCursors: Array<string | undefined> = [];
  let nextListCursor: string | null = null;
  let totalContractsOnTab = 0;
  let listPageBusy = false;
  let newContractEditor: NewContractEditor | null = null;
  let pendingPageFocus: 'previous' | 'next' | null = null;
  let suggestedRulesPanel: SuggestedRulesPanelMount | null = null;
  let standingTasksPanel: ReturnType<typeof mountStandingTasksPanel> | null = null;
  let scopedGrantPanel: ScopedGrantPanelMount | null = null;
  let writeRulesPanel: WriteRulesPanelMount | null = null;
  let chainRulesPanel: ChainRulesPanelMount | null = null;
  let aiLearnedPanel: AiAutomationLearnedPanel | null = null;
  let callerPreapprovalPanel: CallerPreapprovalPanelMount | null = null;
  let appPreapprovalPanel: CallerPreapprovalPanelMount | null = null;
  let approvalAheadBar: ApprovalAheadBarMount | null = null;
  let signInMailLine: SignInMailLineMount | null = null;
  let appCallsBlock: AppCallsBlockMount | null = null;
  let connectPanel: ContractKeyPanelMount | null = null;
  let rulesPanel: PermissionsPanelMount | null = null;
  let detailGrantPanel: ContractGrantsPanelMount | null = null;
  let permissionPanel: ReturnType<typeof mountPermissionRegressionPanel> | null = null;
  let onDetailViewportChange: (() => void) | null = null;
  let closeInventoryWorkspace: ((focus: HTMLElement | null, restoreScroll?: boolean) => void) | null = null;
  let routeOwnedMutationCount = 0;

  const beginRouteOwnedMutation = (): (() => void) => {
    routeOwnedMutationCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      routeOwnedMutationCount = Math.max(0, routeOwnedMutationCount - 1);
    };
  };

  const hasContractsInFlightWork = (): boolean =>
    permissionPanel?.hasInFlightWork() === true
    || permissionPanel?.hasUnsavedChanges() === true
    || routeOwnedMutationCount > 0
    || suggestedRulesPanel?.hasInFlightWork() === true
    || standingTasksPanel?.hasInFlightWork() === true
    || standingTasksPanel?.hasUnsavedChanges() === true
    || scopedGrantPanel?.hasInFlightWork() === true
    || writeRulesPanel?.hasInFlightWork() === true
    || chainRulesPanel?.hasInFlightWork() === true
    || aiLearnedPanel?.hasInFlightWork() === true
    || callerPreapprovalPanel?.pending() === true
    || appPreapprovalPanel?.pending() === true
    || approvalAheadBar?.pending() === true
    || signInMailLine?.pending() === true
    || connectPanel?.hasInFlightWork() === true
    || rulesPanel?.hasInFlightWork() === true
    || detailGrantPanel?.hasInFlightWork() === true;

  const clearBody = (): void => {
    onDetailViewportChange = null;
    closeInventoryWorkspace = null;
    newContractEditor = null;
    permissionPanel?.dispose(); permissionPanel = null;
    standingTasksPanel?.dispose(); standingTasksPanel = null;
    if (suggestedRulesPanel !== null) {
      suggestedRulesPanel.dispose();
      suggestedRulesPanel = null;
    }
    if (scopedGrantPanel !== null) {
      scopedGrantPanel.dispose();
      scopedGrantPanel = null;
    }
    writeRulesPanel?.dispose(); writeRulesPanel = null;
    chainRulesPanel?.dispose(); chainRulesPanel = null;
    aiLearnedPanel?.dispose(); aiLearnedPanel = null;
    callerPreapprovalPanel?.dispose(); callerPreapprovalPanel = null;
    appPreapprovalPanel?.dispose(); appPreapprovalPanel = null;
    approvalAheadBar?.dispose(); approvalAheadBar = null;
    signInMailLine?.dispose(); signInMailLine = null;
    appCallsBlock?.dispose(); appCallsBlock = null;
    if (connectPanel !== null) {
      connectPanel.dispose();
      connectPanel = null;
    }
    rulesPanel?.dispose(); rulesPanel = null;
    if (detailGrantPanel !== null) {
      detailGrantPanel.dispose();
      detailGrantPanel = null;
    }
    clearChildren(inventoryActions);
    clearChildren(body);
  };

  const mountInventoryWorkspace = (options: {
    host: HTMLElement;
    actions: HTMLElement;
    title: string;
    openAttr: string;
    onOpenChange?: (open: boolean) => void;
  }) => {
    const { host, actions, title, openAttr, onOpenChange } = options;
    const opener = makeEl(doc, 'button', 'contracts-inventory-action', title);
    opener.type = 'button';
    opener.setAttribute(openAttr, '');
    opener.setAttribute('aria-controls', host.id);
    opener.setAttribute('aria-expanded', 'false');
    if (listPageBusy) opener.disabled = true;
    actions.appendChild(opener);

    const header = makeEl(doc, 'header', 'contracts-inventory-workspace-head');
    const workspaceTitle = makeEl(doc, 'h2', undefined, title);
    workspaceTitle.tabIndex = -1;
    const back = makeEl(doc, 'button', 'contracts-inventory-action', 'Back to inventory');
    back.type = 'button';
    header.appendChild(workspaceTitle);
    header.appendChild(back);
    host.appendChild(header);

    // The inventory stays mounted while a workspace is open. Save its offsets
    // before hiding it so browsers that clear hidden scroll positions can return.
    const roster = inventoryList();
    const preview = body.querySelector<HTMLElement>(`[${CONTRACTS_PREVIEW_ATTR}]`);
    let returnPosition: {
      page: ListScrollPosition;
      roster?: ListScrollPosition;
      preview?: ListScrollPosition;
    } | undefined;
    const close = (target: HTMLElement | null, restoreScroll = true): void => {
      if (closeInventoryWorkspace === close) {
        closeInventoryWorkspace = null;
        host.removeAttribute(CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR);
        opener.setAttribute('aria-expanded', 'false');
        onOpenChange?.(false);
      }
      focusListTarget(target);
      if (restoreScroll) {
        restoreListScroll(opts.root, returnPosition?.page);
        if (roster) restoreListScroll(roster, returnPosition?.roster);
        if (preview) restoreListScroll(preview, returnPosition?.preview);
      }
      returnPosition = undefined;
    };
    const reveal = (fromToolbar: boolean): void => {
      if (disposed || host.parentNode !== body || closeInventoryWorkspace === close) return;
      closeInventoryWorkspace?.(null, false);
      if (fromToolbar) {
        returnPosition = {
          page: readListScroll(opts.root),
          ...(roster ? { roster: readListScroll(roster) } : {}),
          ...(preview ? { preview: readListScroll(preview) } : {}),
        };
      }
      closeInventoryWorkspace = close;
      host.setAttribute(CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR, '');
      opener.setAttribute('aria-expanded', 'true');
      onOpenChange?.(true);
      if (fromToolbar) {
        restoreListScroll(opts.root, { top: 0, left: 0 });
        focusListTarget(workspaceTitle);
      }
    };
    opener.addEventListener('click', () => {
      if (!listPageBusy && (opener.getClientRects?.().length ?? 0) > 0) reveal(true);
    });
    back.addEventListener('click', () => close(opener));
    return { opener, reveal, close };
  };

  // ── Proposals (ambient, dormant when empty) — list view only ──
  const mountProposals = (actions: HTMLElement, activeTabLink: HTMLElement | undefined): void => {
    if (opts.standingTasks) {
      const section = doc.createElement('section'); section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, ''); body.append(section);
      standingTasksPanel = mountStandingTasksPanel({ host: section, ...opts.standingTasks, ...(opts.subscribe ? { subscribe: opts.subscribe } : {}) });
    }
    if (
      opts.suggestionsListCaller !== undefined
      && opts.suggestionsAcceptCaller !== undefined
      && opts.suggestionsDismissCaller !== undefined
    ) {
      const section = doc.createElement('section');
      section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      suggestedRulesPanel = mountSuggestedRulesPanel({
        host: section,
        document: doc,
        runListSuggestions: opts.suggestionsListCaller,
        runAcceptSuggestion: opts.suggestionsAcceptCaller,
        runDismissSuggestion: opts.suggestionsDismissCaller,
        // Names the door facet against the SAME `listContracts` this route
        // already lists contracts from, so a suggestion's door reads as the
        // exact string its inventory row shows. Absent ⇒ facet falls back to
        // the raw id.
        ...(opts.permissionsListContractsCaller !== undefined
          ? { runListContracts: opts.permissionsListContractsCaller }
          : {}),
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
      body.appendChild(section);
    }
    if (
      opts.scopedSuggestionsListCaller !== undefined
      && opts.scopedSuggestionsAcceptCaller !== undefined
      && opts.scopedSuggestionsDismissCaller !== undefined
    ) {
      const section = doc.createElement('section');
      section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      scopedGrantPanel = mountScopedGrantPanel({
        host: section,
        document: doc,
        runListSuggestions: opts.scopedSuggestionsListCaller,
        runAcceptSuggestion: opts.scopedSuggestionsAcceptCaller,
        runDismissSuggestion: opts.scopedSuggestionsDismissCaller,
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
      body.appendChild(section);
    }
    if (opts.writeRules !== undefined) {
      const section = doc.createElement('section');
      section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      writeRulesPanel = mountWriteRulesPanel({
        host: section,
        document: doc,
        ...opts.writeRules,
        // An AI app's rule names its agreement as the inventory does.
        ...(opts.permissionsListContractsCaller !== undefined
          ? { listContracts: opts.permissionsListContractsCaller }
          : {}),
        // D-402 — the triggers' pre-approvals, and what "Stop allowing" ends elsewhere, read again live.
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
      body.appendChild(section);
    }
    // D-402 slice F4d — the recipes your chats and AI apps run without asking, after what else happens
    // without asking. Ending one ends its site passes and rules for that recipe too, so the write rules
    // above are read again.
    if (opts.callerPreapprovals !== undefined) {
      const section = doc.createElement('section');
      section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      section.setAttribute(CONTRACTS_GLOBAL_APPROVALS_ATTR, '');
      section.setAttribute('aria-label', 'Runs without asking');
      section.id = 'recued-contracts-global-preapprovals';
      section.hidden = true;
      const workspace = mountInventoryWorkspace({
        host: section,
        actions,
        title: 'Runs without asking',
        openAttr: CONTRACTS_APPROVALS_OPEN_ATTR,
      });
      workspace.opener.hidden = true;
      body.appendChild(section);
      callerPreapprovalPanel = mountCallerPreapprovalPanel({
        host: section,
        document: doc,
        callers: opts.callerPreapprovals,
        heading: 'Recipes that run without asking',
        headingLevel: 2,
        ...(previewMedia ? { callerColumns: previewMedia } : {}),
        intro: 'Each is an “Always” you answered when your chats or an AI app asked to run a recipe. Stop allowing one and '
          + 'it asks again from then on; its site passes and rules for that recipe end with it.',
        onEnded: () => { void writeRulesPanel?.refresh(); },
        onVisibilityChange: (visible) => {
          const focused = doc.activeElement;
          const reviewing = section.hasAttribute(CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR);
          workspace.opener.hidden = !visible;
          if (visible) return;
          const restoreFocus = focused === workspace.opener
            || (reviewing && (focused === doc.body || section.contains(focused)));
          workspace.close(restoreFocus ? activeTabLink ?? null : null);
        },
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
    }
    // D-348 — a request the owner repeats, and its rule, beside the write rules.
    if (opts.chainRules !== undefined) {
      const section = doc.createElement('section');
      section.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      chainRulesPanel = mountChainRulesPanel({ host: section, document: doc, ...opts.chainRules });
      body.appendChild(section);
    }
    // D-410 slice 7, part 3 — what the owner's AI automations have learned, each rule linking to its automation's page,
    // with End rule. Dormant while there are none, as the rules above are.
    if (opts.aiAutomationLearned !== undefined) {
      aiLearnedPanel = mountAiAutomationLearnedPanel({
        document: doc,
        read: opts.aiAutomationLearned.list,
        end: opts.aiAutomationLearned.end,
        automationHref: (automation_id) => serializeShellRoute('automation', 'dishes', automation_id),
        hideWhenEmpty: true,
        headingLevel: 2,
      });
      aiLearnedPanel.host.setAttribute(CONTRACTS_ROUTE_PROPOSALS_ATTR, '');
      body.appendChild(aiLearnedPanel.host);
    }
  };

  // ── D-327 — the rules for every agreement (list view only) ──
  // An override names no agreement — it is keyed on who (you, or any app with
  // an agreement) × ingredient × operation — so it applies across every
  // agreement at once. It sat on each agreement's Connect tab as "Extra rules",
  // where it read as that agreement's own. It lives here, beside the inventory,
  // collapsed and loaded on first open (most owners never write one).
  const mountRules = (actions: HTMLElement): void => {
    const list = opts.permissionsListOverridesCaller;
    const remove = opts.permissionsDeleteOverrideCaller;
    if (list === undefined || remove === undefined) return;
    const title = 'Rules for every contract';
    const section = doc.createElement('details');
    section.setAttribute(CONTRACTS_ROUTE_RULES_ATTR, '');
    section.id = 'recued-contracts-global-rules';
    const summary = doc.createElement('summary');
    summary.textContent = title;
    section.appendChild(summary);
    const workspace = mountInventoryWorkspace({
      host: section,
      actions,
      title,
      openAttr: CONTRACTS_RULES_OPEN_ATTR,
      onOpenChange: (open) => {
        section.open = open;
        if (open) loadRules();
      },
    });
    section.appendChild(makeEl(
      doc,
      'p',
      'contracts-section-copy',
      'A rule applies to every contract at once, and to you when you choose "You". Use one '
        + 'to stop something everywhere, or to always be asked first. To change what one '
        + 'contract may do, open it and use Actions, Records and Recipes.',
    ));
    const host = doc.createElement('div');
    section.appendChild(host);
    const loadRules = (): void => {
      if (!section.open || rulesPanel !== null || disposed || section.parentNode !== body) return;
      rulesPanel = mountPermissionsPanel({
        host,
        document: doc,
        runListOverrides: list,
        runDeleteOverride: remove,
        ...(opts.permissionsUpsertOverrideCaller !== undefined
          ? { runUpsertOverride: opts.permissionsUpsertOverrideCaller }
          : {}),
        ...(opts.permissionsListCatalogOperationsCaller !== undefined
          ? { runListCatalogOperations: opts.permissionsListCatalogOperationsCaller }
          : {}),
      });
    };
    section.addEventListener('toggle', () => {
      if (section.parentNode !== body) return;
      if (section.open) workspace.reveal(false);
      else workspace.close(null, false);
    });
    body.appendChild(section);
  };

  // ── New-contract authoring flow ─────────────────────────────────────
  // A toggle button reveals a small mint form. The form is STATE-DRIVEN where
  // the fake DOM can't fire `change` (door toggles flip a draft + their own
  // `data-checked`); the text/number fields are read straight off the inputs at
  // submit. Mint → navigate to the fresh contract's DETAIL Connect tab; the
  // stateless route re-mounts there (no in-place swap). Grants start fail-closed
  // (a wildcard `scope: {}` with NO grant rows + a default-deny door token).
  const mountNewContractAction = (
    parent: HTMLElement,
    actions: HTMLElement,
    mintCaller: PermissionsMintContractCaller,
    workspace: HTMLElement | null,
  ): NewContractEditor => {
    const wrap = makeEl(doc, 'div', 'contracts-new-wrap');

    const button = makeEl(
      doc,
      'button',
      'contracts-new-button',
      '+ New contract',
    );
    button.setAttribute('type', 'button');
    button.setAttribute(CONTRACTS_ROUTE_NEW_BUTTON_ATTR, '');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'recued-contracts-new-contract-form');
    if (listPageBusy) button.setAttribute('disabled', '');
    wrap.appendChild(button);

    const form = makeEl(doc, 'div', 'contracts-new-form');
    form.setAttribute(CONTRACTS_ROUTE_NEW_FORM_ATTR, '');
    form.setAttribute('data-kind', 'contract');
    form.setAttribute('id', 'recued-contracts-new-contract-form');
    form.setAttribute('role', 'group');
    form.setAttribute('aria-label', 'New contract');
    form.appendChild(makeEl(doc, 'h3', 'contracts-new-heading', 'New contract'));

    const nameField = makeEl(doc, 'label', 'contracts-new-field');
    nameField.appendChild(makeEl(doc, 'span', undefined, 'Contract name'));
    const nameInput = makeEl(doc, 'input');
    nameInput.setAttribute('type', 'text');
    nameInput.setAttribute('placeholder', 'e.g. Shared research workspace');
    nameInput.setAttribute(CONTRACTS_ROUTE_NEW_NAME_ATTR, '');
    nameField.appendChild(nameInput);
    form.appendChild(nameField);

    const doorRow = makeEl(doc, 'div', 'contracts-new-doors');
    // D-207 — a `reception` door is DERIVED, never authored: `bindReceptionDoor` mints it
    // from a (form, recipe) pair, with a scope computed from what the recipe actually does
    // and a contract_id the pair row points at. A hand-minted one would have no pair
    // pointing at it, so no dispatch could ever resolve to it — an inert row that looks
    // like a live public door. Hence SHOWN_DOOR_TYPES (see its note), not DOOR_TYPES.
    const doorDraft: Record<DoorType, boolean> = {
      mcp: false,
      mcp_chat: false,
      llm_gateway: false,
      reception: false,
      webhook: false,
    };
    for (const dt of SHOWN_DOOR_TYPES) {
      const toggle = makeEl(doc, 'button', undefined, DOOR_TYPE_LABELS[dt]);
      toggle.setAttribute('type', 'button');
      toggle.setAttribute(CONTRACTS_ROUTE_NEW_DOOR_ATTR, '');
      toggle.setAttribute('data-door', dt);
      toggle.setAttribute('data-checked', 'false');
      toggle.setAttribute('aria-pressed', 'false');
      toggle.addEventListener('click', () => {
        doorDraft[dt] = !doorDraft[dt];
        toggle.setAttribute('data-checked', doorDraft[dt] ? 'true' : 'false');
        toggle.setAttribute('aria-pressed', doorDraft[dt] ? 'true' : 'false');
      });
      doorRow.appendChild(toggle);
    }
    form.appendChild(doorRow);

    const limits = makeEl(doc, 'div', 'contracts-new-limits');
    const useLimit = makeEl(doc, 'div', 'contracts-new-use-limit');
    const capField = makeEl(doc, 'label', 'contracts-new-field');
    capField.appendChild(makeEl(doc, 'span', undefined, 'Use limit, if you want one'));
    const capInput = makeEl(doc, 'input');
    capInput.setAttribute('type', 'number');
    capInput.setAttribute('min', '1');
    capInput.setAttribute('placeholder', 'unlimited');
    capInput.setAttribute(CONTRACTS_ROUTE_NEW_CAP_ATTR, '');
    capField.appendChild(capInput);
    useLimit.appendChild(capField);
    const capPeriodField = makeEl(doc, 'label', 'contracts-new-field');
    const capPeriodLabel = 'Refill period';
    capPeriodField.appendChild(makeEl(doc, 'span', 'contracts-new-period-label', capPeriodLabel));
    const capPeriod = makeEl(doc, 'select');
    capPeriod.setAttribute(CONTRACTS_ROUTE_NEW_CAP_PERIOD_ATTR, '');
    capPeriod.setAttribute('aria-label', capPeriodLabel);
    for (const period of USAGE_CAP_PERIODS) {
      const option = makeEl(doc, 'option', undefined, USAGE_CAP_PERIOD_OPTION_LABEL[period]);
      option.setAttribute('value', period);
      capPeriod.appendChild(option);
    }
    (capPeriod as unknown as { value: string }).value = 'total';
    capPeriodField.appendChild(capPeriod);
    useLimit.appendChild(capPeriodField);
    limits.appendChild(useLimit);

    const expiryField = makeEl(doc, 'label', 'contracts-new-field');
    expiryField.appendChild(makeEl(doc, 'span', undefined, 'Expiry (optional)'));
    const expiryInput = makeEl(doc, 'input');
    expiryInput.setAttribute('type', 'datetime-local');
    expiryInput.setAttribute(CONTRACTS_ROUTE_NEW_EXPIRY_ATTR, '');
    expiryField.appendChild(expiryInput);
    limits.appendChild(expiryField);
    form.appendChild(limits);

    const error = makeEl(doc, 'p');
    error.setAttribute(CONTRACTS_ROUTE_NEW_ERROR_ATTR, '');
    error.setAttribute('role', 'alert');
    error.setAttribute('aria-live', 'polite');
    form.appendChild(error);

    const submit = makeEl(doc, 'button', 'contracts-new-submit', 'Create contract');
    submit.setAttribute('type', 'button');
    submit.setAttribute(CONTRACTS_ROUTE_NEW_SUBMIT_ATTR, '');
    form.appendChild(submit);

    const setError = (msg: string | null): void => {
      error.textContent = msg ?? '';
    };

    let submitting = false;
    let formOpen = false;
    let returnScroll: {
      page: ListScrollPosition;
      roster?: ListScrollPosition;
      preview?: ListScrollPosition;
    } | undefined;
    const setFormOpen = (open: boolean): void => {
      formOpen = open;
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? 'Cancel new contract' : '+ New contract';
      if (!open) form.remove();
      else if (workspace === null) wrap.appendChild(form);
      else workspace.prepend(form);
    };
    const focusEditorField = (target: HTMLElement): void => {
      focusListTarget(target);
      if (canPreview()) target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    button.addEventListener('click', () => {
      if (submitting || listPageBusy || disposed || !body.contains(parent)) return;
      const roster = inventoryList();
      const preview = workspace?.querySelector<HTMLElement>(`[${CONTRACTS_PREVIEW_ATTR}]`);
      if (formOpen) {
        setFormOpen(false);
        focusListTarget(button);
        restoreListScroll(opts.root, returnScroll?.page);
        if (roster) restoreListScroll(roster, returnScroll?.roster);
        if (preview) restoreListScroll(preview, returnScroll?.preview);
        returnScroll = undefined;
        return;
      }
      if (canPreview()) {
        returnScroll = {
          page: readListScroll(opts.root),
          ...(roster ? { roster: readListScroll(roster) } : {}),
          ...(preview ? { preview: readListScroll(preview) } : {}),
        };
      }
      setFormOpen(true);
      focusEditorField(nameInput);
    });

    const setPagerDisabled = (pending: boolean): void => {
      for (const attr of [CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR, CONTRACTS_ROUTE_PAGE_NEXT_ATTR]) {
        const control = parent.querySelector(`[${attr}]`);
        if (!control || control.getAttribute('disabled') !== null) continue;
        if (pending) control.setAttribute('aria-disabled', 'true');
        else control.removeAttribute('aria-disabled');
      }
    };
    const doSubmit = async (): Promise<void> => {
      if (!formOpen || submitting || listPageBusy || disposed || !body.contains(parent)) return;
      const name = nameInput.value.trim();
      if (name.length === 0) {
        setError('Give this contract a name.');
        focusEditorField(nameInput);
        return;
      }
      const doorTypes = SHOWN_DOOR_TYPES.filter((dt) => doorDraft[dt]);
      const capRaw = capInput.value.trim();
      let cap: number | undefined;
      if (capRaw.length > 0) {
        cap = Number(capRaw);
        if (!Number.isInteger(cap) || cap <= 0) {
          setError('The limit has to be a whole number above zero.');
          focusEditorField(capInput);
          return;
        }
      }
      const expiryRaw = expiryInput.value.trim();
      let expiry: number | undefined;
      if (expiryRaw.length > 0) {
        const parsed = Date.parse(expiryRaw);
        if (Number.isNaN(parsed)) {
          setError('Type a real end date.');
          focusEditorField(expiryInput);
          return;
        }
        expiry = parsed;
      }

      const capPeriodValue = (): UsageCapPeriod => {
        const raw = (capPeriod as unknown as { value?: string }).value;
        return isUsageCapPeriod(raw) ? raw : 'total';
      };

      setError(null);
      submitting = true;
      submit.textContent = 'Creating…';
      submit.setAttribute('aria-disabled', 'true');
      submit.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-disabled', 'true');
      setPagerDisabled(true);
      const releaseOwnership = beginRouteOwnedMutation();
      try {
        const request: MintContractRequest = {
          display_name: name,
          scope: {},
          // D-327 — every agreement made here is its key's whole authority: its
          // key reads its tools from these grants, which start off.
          key_authority: 'contract',
          ...(doorTypes.length > 0 ? { door_types: doorTypes } : {}),
          ...(cap !== undefined ? { max_uses: cap } : {}),
          // Only alongside a count, and only when it is not the default: the rpc
          // refuses a period with nothing to refill, and `'total'` is the absence
          // of a period rather than a period named 'total'.
          ...(cap !== undefined && capPeriodValue() !== 'total'
            ? { use_period: capPeriodValue() }
            : {}),
          ...(expiry !== undefined ? { expiry_at: expiry } : {}),
        };
        const view = await mintCaller(request);
        // The mint is durable before its intentional detail handoff. Release
        // the leave guard so that handoff does not confirm against itself.
        releaseOwnership();
        if (disposed) return;
        navigate(contractDetailAddress(
          view.contract_id,
          'others',
          'connect',
        ).hash);
      } catch (err) {
        if (disposed) return;
        submitting = false;
        submit.textContent = 'Create contract';
        submit.removeAttribute('aria-disabled');
        submit.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        setPagerDisabled(false);
        setError(errMessage(err));
        focusEditorField(submit);
      } finally {
        releaseOwnership();
      }
    };
    submit.addEventListener('click', () => {
      void doSubmit();
    });

    actions.appendChild(wrap);
    return {
      pending: () => submitting,
      dismissForPreview: () => {
        if (submitting) return false;
        if (formOpen) setFormOpen(false);
        returnScroll = undefined;
        return true;
      },
    };
  };

  const inventoryList = () => body.querySelector<HTMLElement>(`[${CONTRACTS_ROUTE_LIST_ATTR}]`);
  const findInventoryRow = (contractId: string): HTMLElement | undefined =>
    Array.from(body.querySelectorAll<HTMLElement>(`[${CONTRACTS_ROUTE_ROW_ATTR}]`))
      .find((row) => row.getAttribute(CONTRACTS_ROUTE_ROW_ID_ATTR) === contractId);

  const positionSelfRow = (): void => {
    if (activeListTab !== 'built-in') return;
    const pinned = body.querySelector<HTMLElement>(`[${CONTRACTS_PINNED_SELF_ATTR}]`);
    if (pinned === null) return;
    const link = findInventoryRow(OWNER_CONTRACT_ID);
    const item = link?.parentElement;
    const host = canPreview() ? pinned : inventoryList();
    if (!item || !host || item.parentElement === host) return;
    const restoreFocus = doc.activeElement === link;
    host.prepend(item);
    if (restoreFocus) focusListTarget(link);
  };

  const openListContract = (row: ContractRowVM): void => {
    if (listPageBusy || hasContractsInFlightWork()) return;
    closingDetail = false;
    const roster = canPreview() ? inventoryList() : null;
    const rosterScroll = roster ? readListScroll(roster) : undefined;
    const key = Math.random().toString(36).slice(2);
    const listHash = view?.location?.hash || contractsHistory.current().hash;
    const pageScroll = readListScroll(opts.root);
    const result = contractsHistory.navigate(contractDetailAddress(row.contract_id, activeListTab), {
      state: { recuedContractListVisit: key },
    });
    listReturn = {
      contractId: row.contract_id,
      tab: activeListTab,
      listHash,
      key: result.committed && result.mode === 'push' ? key : null,
      rosterScroll,
      pageScroll,
      rows,
      cursor: currentListCursor,
      previousCursors: previousListCursors,
      nextCursor: nextListCursor,
      total: totalContractsOnTab,
      loadError: loadErrorMessage,
    };
    if (roster) previewedContractId = row.contract_id;
    renderDetail(row);
  };

  const paintContractPreview = (): HTMLElement | null => {
    const pane = body.querySelector<HTMLElement>(`[${CONTRACTS_PREVIEW_ATTR}]`);
    if (pane === null) return null;
    clearChildren(pane);
    const desktop = canPreview();
    const selected = desktop ? findContractOnPage(rows, activeListTab, previewedContractId) : undefined;
    for (const anchor of body.querySelectorAll<HTMLElement>(`[${CONTRACTS_ROUTE_ROW_ATTR}]`)) {
      if (desktop) anchor.setAttribute('aria-keyshortcuts', 'Space');
      else anchor.removeAttribute('aria-keyshortcuts');
      if (selected && anchor.getAttribute(CONTRACTS_ROUTE_ROW_ID_ATTR) === selected.contract_id) {
        anchor.setAttribute('aria-current', 'true');
      } else {
        anchor.removeAttribute('aria-current');
      }
    }
    if (selected === undefined) {
      if (activeListTab === 'others' && rows.length === 0) return null;
      const hint = activeListTab === 'built-in'
        ? 'Select a contract to see its status and where to manage it.'
        : activeListTab === 'customer'
          ? 'Select a template to see how it is used.'
          : 'Select a contract to see its status and limits.';
      pane.appendChild(makeEl(doc, 'p', 'contracts-section-copy', hint));
      return null;
    }

    const header = makeEl(doc, 'div', 'contracts-preview-head');
    const title = makeEl(doc, 'h3', undefined, selected.display_name);
    title.tabIndex = -1;
    header.appendChild(title);
    appendLifecyclePill(doc, header, selected);
    pane.appendChild(header);

    const facts = doc.createElement('dl');
    const appendFact = (label: string, value: string | HTMLElement): void => {
      const description = doc.createElement('dd');
      description.append(value);
      facts.appendChild(makeEl(doc, 'dt', undefined, label));
      facts.appendChild(description);
    };
    const derived = anonymousDoorType(selected);
    const customerTemplate = isCustomerTemplateRow(selected);
    if (selected.is_self) {
      appendFact('Source', 'Your Recued account');
    } else if (customerTemplate) {
      appendFact('When access is issued', 'Recued copies this template’s Actions and Records permissions into the customer’s contract.');
    } else if (derived !== null) {
      const reception = derived === 'reception';
      const manage = makeEl(doc, 'a', 'contracts-link', reception ? 'Reception endpoints' : 'Connections → Webhooks');
      manage.setAttribute('href', reception
        ? serializeShellRoute('reception', 'endpoints')
        : serializeShellRoute('connections', 'webhooks'));
      appendFact('Source', DERIVED_DOOR_BADGES[derived]);
      appendFact('Purpose', DERIVED_DOOR_META[derived]);
      appendFact('Manage in', manage);
    } else {
      const methods = selected.lifecycle_state === 'active'
        ? backedDoorTypes(selected.door_types).map((door) => DOOR_TYPE_LABELS[door]) : [];
      appendFact('Connection methods', methods.length === 0 ? 'None enabled' : methods.join(', '));
      appendFact('Usage and expiry', limitsSummary(selected));
    }
    pane.appendChild(facts);

    const actions = makeEl(doc, 'div', 'contracts-preview-actions');
    const open = makeEl(doc, 'a', undefined, customerTemplate ? 'Open template' : 'Open contract');
    open.setAttribute(CONTRACTS_PREVIEW_OPEN_ATTR, '');
    open.setAttribute('href', contractDetailAddress(selected.contract_id, activeListTab).hash);
    if (listPageBusy) open.setAttribute('aria-disabled', 'true');
    open.addEventListener('click', (event) => {
      if (isModifiedClick(event) || hasContractsInFlightWork()) return;
      event.preventDefault();
      if (canPreview() && pane.contains(open)) openListContract(selected);
    });
    const close = makeEl(doc, 'button', undefined, 'Close preview');
    close.type = 'button';
    close.addEventListener('click', closeContractPreview);
    actions.append(open, close);
    pane.appendChild(actions);
    pane.scrollTop = 0;
    return title;
  };

  const closeContractPreview = (): void => {
    const previous = previewedContractId;
    if (previous === null) return;
    previewedContractId = null;
    paintContractPreview();
    focusListTarget(findInventoryRow(previous));
  };

  const previewContract = (row: ContractRowVM): void => {
    if (newContractEditor?.dismissForPreview() === false) return;
    previewedContractId = row.contract_id;
    focusListTarget(paintContractPreview());
  };

  const renderList = (returnPosition?: ContractListReturn): void => {
    clearBody();
    viewMode = 'list';
    selectedContractId = null;
    activeTab = null;

    const listTabs = makeEl(doc, 'nav', 'contracts-list-tabs');
    listTabs.setAttribute('role', 'tablist');
    listTabs.setAttribute('aria-label', 'Kinds of contract');
    listTabs.setAttribute('aria-orientation', 'horizontal');
    const tabLabels: Record<ContractsListTab, string> = {
      'built-in': 'Built-in',
      customer: 'Customer',
      others: 'Others',
    };
    const tabLinks: Array<{
      id: ContractsListTab;
      link: HTMLAnchorElement;
    }> = [];
    for (const tab of CONTRACTS_LIST_TABS) {
      const link = doc.createElement('a');
      link.setAttribute(CONTRACTS_ROUTE_LIST_TAB_ATTR, '');
      link.setAttribute('data-tab', tab);
      link.setAttribute('role', 'tab');
      link.setAttribute('id', listTabId(tab));
      link.setAttribute('aria-controls', CONTRACTS_LIST_PANEL_ID);
      link.setAttribute('href', listTabRoute(tab));
      link.setAttribute('aria-selected', tab === activeListTab ? 'true' : 'false');
      link.setAttribute('tabindex', tab === activeListTab ? '0' : '-1');
      if (tab === activeListTab) link.setAttribute('aria-current', 'page');
      link.textContent = tabLabels[tab];
      link.addEventListener('click', (event) => {
        const click = event as MouseEvent | undefined;
        if (
          tab === activeListTab
          || hasContractsInFlightWork()
          || (
            click !== undefined
            && (
              click.button !== 0
              || click.metaKey
              || click.ctrlKey
              || click.altKey
              || click.shiftKey
            )
          )
        ) {
          return;
        }
        pendingListTabFocusByDocument.set(doc, tab);
      });
      link.addEventListener('keydown', (event) => {
        const currentIndex = tabLinks.findIndex((entry) => entry.id === tab);
        if (currentIndex < 0) return;
        let nextIndex: number | null = null;
        if (event.key === 'ArrowRight') {
          nextIndex = (currentIndex + 1) % tabLinks.length;
        } else if (event.key === 'ArrowLeft') {
          nextIndex = (currentIndex - 1 + tabLinks.length) % tabLinks.length;
        } else if (event.key === 'Home') {
          nextIndex = 0;
        } else if (event.key === 'End') {
          nextIndex = tabLinks.length - 1;
        }
        if (nextIndex === null) return;
        event.preventDefault();
        tabLinks[nextIndex]!.link.click();
      });
      tabLinks.push({ id: tab, link });
      listTabs.appendChild(link);
    }
    body.appendChild(listTabs);

    if (loadErrorMessage !== null) {
      const note = makeEl(
        doc,
        'p',
        undefined,
        `Recued could not load some of your contracts: ${loadErrorMessage}`,
      );
      note.setAttribute(CONTRACTS_ROUTE_ERROR_ATTR, '');
      body.appendChild(note);
    }

    const appendRows = (
      list: HTMLElement,
      listRows: ReadonlyArray<ContractRowVM>,
    ): void => {
      for (const row of listRows) {
        const li = doc.createElement('li');
        const anchor = doc.createElement('a');
        anchor.setAttribute(CONTRACTS_ROUTE_ROW_ATTR, '');
        anchor.setAttribute(CONTRACTS_ROUTE_ROW_ID_ATTR, row.contract_id);
        anchor.setAttribute(
          'href',
          contractDetailAddress(
            row.contract_id,
            listTabForRow(row),
          ).hash,
        );
        anchor.addEventListener('click', (event) => {
          const click = event as MouseEvent | undefined;
          const showPreview = canPreview() && click !== undefined && click.detail > 0;
          if (isModifiedClick(click) || (!showPreview && hasContractsInFlightWork())) return;
          (event as (Event & { preventDefault?: () => void }) | undefined)
            ?.preventDefault?.();
          if (listPageBusy) return;
          if (showPreview) previewContract(row);
          else openListContract(row);
        });
        anchor.addEventListener('keydown', (event) => {
          if (event.key !== ' ' || !canPreview() || listPageBusy) return;
          event.preventDefault();
          previewContract(row);
        });
        if (anonymousDoorType(row) !== null) {
          anchor.setAttribute(CONTRACTS_ROUTE_ANONYMOUS_ATTR, '');
        }

        anchor.appendChild(
          makeEl(doc, 'span', 'contracts-row-name', row.display_name),
        );
        appendBadgeAndPill(doc, anchor, row);
        anchor.appendChild(
          makeEl(doc, 'span', 'contracts-row-meta', limitsSummary(row)),
        );

        li.appendChild(anchor);
        list.appendChild(li);
      }
    };

    const panel = makeEl(doc, 'section', 'contracts-inventory-section');
    panel.setAttribute(CONTRACTS_ROUTE_LIST_PANEL_ATTR, '');
    panel.setAttribute('data-tab', activeListTab);
    panel.setAttribute('id', CONTRACTS_LIST_PANEL_ID);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', listTabId(activeListTab));

    const appendPager = (
      host: HTMLElement,
      emptyStatus: string,
      whose = '',
    ): void => {
      const pager = makeEl(doc, 'div');
      pager.setAttribute(CONTRACTS_ROUTE_PAGER_ATTR, '');
      const status = makeEl(doc, 'span');
      status.setAttribute(CONTRACTS_ROUTE_PAGE_STATUS_ATTR, '');
      const pageStart = previousListCursors.length * CONTRACTS_ROUTE_PAGE_SIZE;
      const pageEnd = pageStart + rows.length;
      const hasPageNavigation = previousListCursors.length > 0
        || nextListCursor !== null;
      const total = Math.max(totalContractsOnTab, pageEnd);
      status.textContent = rows.length === 0
        ? `${emptyStatus}${hasPageNavigation ? ' on this page' : ''}`
        : `Showing ${pageStart + 1}–${pageEnd} of ${whose === '' ? total : counted(total, `contract${whose}`, `contracts${whose}`)}`;
      pager.appendChild(status);

      const previousOwnsLoad = listPageBusy && pendingPageFocus === 'previous';
      const previous = makeEl(
        doc,
        'button',
        undefined,
        previousOwnsLoad ? 'Loading…' : 'Previous',
      );
      previous.setAttribute('type', 'button');
      previous.setAttribute(CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR, '');
      if (previousOwnsLoad) {
        previous.setAttribute('aria-label', 'Loading previous page');
        previous.setAttribute('aria-disabled', 'true');
        previous.setAttribute('aria-busy', 'true');
      } else if (listPageBusy || previousListCursors.length === 0) {
        previous.setAttribute('disabled', '');
      } else {
        previous.addEventListener('click', () => {
          const prior = previousListCursors[previousListCursors.length - 1];
          void loadListPage(prior, 'previous');
        });
      }
      pager.appendChild(previous);

      const nextOwnsLoad = listPageBusy && pendingPageFocus === 'next';
      const next = makeEl(
        doc,
        'button',
        undefined,
        nextOwnsLoad ? 'Loading…' : 'Next',
      );
      next.setAttribute('type', 'button');
      next.setAttribute(CONTRACTS_ROUTE_PAGE_NEXT_ATTR, '');
      if (nextOwnsLoad) {
        next.setAttribute('aria-label', 'Loading next page');
        next.setAttribute('aria-disabled', 'true');
        next.setAttribute('aria-busy', 'true');
      } else if (listPageBusy || nextListCursor === null) {
        next.setAttribute('disabled', '');
      } else {
        next.addEventListener('click', () => {
          void loadListPage(nextListCursor ?? undefined, 'next');
        });
      }
      pager.appendChild(next);
      host.appendChild(pager);
    };

    const isBuiltIn = activeListTab === 'built-in';
    const isCustomer = activeListTab === 'customer';
    const mintCaller = !isBuiltIn && !isCustomer && opts.contractsListCaller !== undefined
      ? opts.permissionsMintContractCaller : undefined;
    const showPreviewPane = previewMedia !== undefined && (isBuiltIn || rows.length > 0 || mintCaller !== undefined);
    const workspace = showPreviewPane ? makeEl(doc, 'div', 'contracts-list-workspace') : null;
    const sectionHeading = makeEl(doc, 'div', 'contracts-section-head');
    sectionHeading.appendChild(makeEl(doc, 'h2', 'contracts-section-title',
      isBuiltIn ? 'Contracts Recued makes itself' : isCustomer ? 'Customer templates' : 'Other contracts'));
    panel.appendChild(sectionHeading);
    if (isBuiltIn) {
      panel.appendChild(
        makeEl(
          doc,
          'p',
          'contracts-section-copy',
          'You always exist. The ones for your public form and for services are made '
            + 'by those features. Change what they may do and read here.',
        ),
      );
    } else {
      panel.appendChild(
        makeEl(
          doc,
          'p',
          'contracts-section-copy',
          isCustomer
            ? 'A template says what a customer may do and read. Recued copies it when you give someone '
              + 'access. The customers themselves live under Seller.'
            : 'Access for AI apps, programs, and shared keys.',
        ),
      );
      if (isCustomer) {
        const sellerLink = makeEl(doc, 'a', 'contracts-link contracts-seller-link', 'Open Seller →');
        sellerLink.setAttribute('href', serializeShellRoute('settings', 'seller'));
        sectionHeading.appendChild(sellerLink);
      } else if (mintCaller !== undefined) {
        newContractEditor = mountNewContractAction(panel, sectionHeading, mintCaller, workspace);
      }
    }

    const listHost = showPreviewPane ? makeEl(doc, 'div', 'contracts-roster') : panel;
    if (isBuiltIn) {
      appendPager(listHost, 'No contracts you look after', ' you look after');
    } else {
      appendPager(
        listHost,
        isCustomer ? 'No customer templates' : 'No other contracts',
      );
    }
    if (showPreviewPane && isBuiltIn) {
      const pinned = doc.createElement('ul');
      pinned.setAttribute(CONTRACTS_PINNED_SELF_ATTR, '');
      pinned.setAttribute('aria-label', 'Your contract');
      listHost.appendChild(pinned);
    }
    if (isBuiltIn || rows.length > 0) {
      const list = makeEl(doc, 'ul');
      list.setAttribute(CONTRACTS_ROUTE_LIST_ATTR, '');
      appendRows(list, isBuiltIn ? [SELF_ROW, ...rows] : rows);
      listHost.appendChild(list);
    } else {
      listHost.appendChild(makeEl(doc, 'p', 'contracts-section-copy', isCustomer
        ? 'No customer templates yet.'
        : 'No other contracts on this page.'));
    }

    if (workspace !== null) {
      const pane = doc.createElement('section');
      pane.setAttribute(CONTRACTS_PREVIEW_ATTR, '');
      pane.setAttribute('aria-label', 'Contract preview');
      pane.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        closeContractPreview();
      });
      workspace.append(listHost, pane);
      panel.appendChild(workspace);
    }

    body.appendChild(panel);
    positionSelfRow();
    if (canPreview()) paintContractPreview();

    // Staged-trust proposals are user decisions, not contract inventory. Keep
    // their existing dormant-when-empty behavior after the active inventory.
    mountProposals(inventoryActions, tabLinks.find((entry) => entry.id === activeListTab)?.link);
    mountRules(inventoryActions);

    if (returnPosition !== undefined) {
      const target = findInventoryRow(returnPosition.contractId) ?? heading;
      if (target === heading) heading.tabIndex = -1;
      focusListTarget(target);
      restoreListScroll(opts.root, returnPosition.pageScroll);
      const roster = canPreview() ? inventoryList() : null;
      if (roster) restoreListScroll(roster, returnPosition.rosterScroll);
      // A resize across the preview breakpoint changes which element owns scroll.
      if ((roster !== null) !== (returnPosition.rosterScroll !== undefined)) {
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
      return;
    }

    const requestedTabFocus = pendingListTabFocusByDocument.get(doc);
    if (requestedTabFocus !== undefined) {
      pendingListTabFocusByDocument.delete(doc);
    }
    if (requestedTabFocus === activeListTab) {
      tabLinks.find((entry) => entry.id === activeListTab)?.link.focus({
        preventScroll: true,
      });
      return;
    }

    const returnFocusId = pendingListFocusByDocument.get(doc);
    if (returnFocusId !== undefined) {
      pendingListFocusByDocument.delete(doc);
      const returnRow = findInventoryRow(returnFocusId);
      if (returnRow !== undefined) {
        returnRow.focus({ preventScroll: true });
      } else {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    } else if (pendingPageFocus !== null && listPageBusy) {
      const attr = pendingPageFocus === 'previous'
        ? CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR
        : CONTRACTS_ROUTE_PAGE_NEXT_ATTR;
      const owner = body.querySelector(`[${attr}]`) as HTMLElement | null;
      owner?.focus({ preventScroll: true });
    } else if (pendingPageFocus !== null) {
      const requestedDirection = pendingPageFocus;
      pendingPageFocus = null;
      const findEnabledPageControl = (
        direction: 'previous' | 'next',
      ): HTMLElement | null => {
        const attr = direction === 'previous'
          ? CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR
          : CONTRACTS_ROUTE_PAGE_NEXT_ATTR;
        const control = body.querySelector(`[${attr}]`) as HTMLElement | null;
        return control?.getAttribute('disabled') === null ? control : null;
      };
      const oppositeDirection = requestedDirection === 'previous'
        ? 'next'
        : 'previous';
      const firstRow = loadErrorMessage === null && rows[0] !== undefined
        ? findInventoryRow(rows[0].contract_id)
        : undefined;
      const target = firstRow
        ?? findEnabledPageControl(requestedDirection)
        ?? findEnabledPageControl(oppositeDirection)
        ?? heading;
      if (target === heading) heading.setAttribute('tabindex', '-1');
      focusListTarget(target);
      if (loadErrorMessage === null) {
        restoreListScroll(opts.root, { top: 0, left: 0 });
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
  };

  const markPageRequestBusy = (
    direction: 'next' | 'previous',
  ): void => {
    const ownerAttr = direction === 'previous'
      ? CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR
      : CONTRACTS_ROUTE_PAGE_NEXT_ATTR;
    const siblingAttr = direction === 'previous'
      ? CONTRACTS_ROUTE_PAGE_NEXT_ATTR
      : CONTRACTS_ROUTE_PAGE_PREVIOUS_ATTR;
    const owner = body.querySelector(`[${ownerAttr}]`) as HTMLElement | null;
    const sibling = body.querySelector(`[${siblingAttr}]`) as HTMLElement | null;
    if (owner !== null) {
      owner.textContent = 'Loading…';
      owner.setAttribute(
        'aria-label',
        direction === 'previous' ? 'Loading previous page' : 'Loading next page',
      );
      owner.setAttribute('aria-disabled', 'true');
      owner.setAttribute('aria-busy', 'true');
      owner.focus({ preventScroll: true });
    }
    sibling?.setAttribute('disabled', '');
    body.querySelector(`[${CONTRACTS_PREVIEW_OPEN_ATTR}]`)?.setAttribute('aria-disabled', 'true');
    inventoryActions.querySelector(`[${CONTRACTS_RULES_OPEN_ATTR}]`)?.setAttribute('disabled', '');
    inventoryActions.querySelector(`[${CONTRACTS_APPROVALS_OPEN_ATTR}]`)?.setAttribute('disabled', '');
    body.querySelector(`[${CONTRACTS_ROUTE_NEW_BUTTON_ATTR}]`)?.setAttribute('disabled', '');
    body.querySelector(`[${CONTRACTS_ROUTE_NEW_SUBMIT_ATTR}]`)?.setAttribute('aria-disabled', 'true');
  };

  const restoreContractList = (position: ContractListReturn): void => {
    closingDetail = false;
    activeListTab = position.tab;
    rows = position.rows;
    currentListCursor = position.cursor;
    previousListCursors = position.previousCursors;
    nextListCursor = position.nextCursor;
    totalContractsOnTab = position.total;
    loadErrorMessage = position.loadError;
    previewedContractId = position.contractId;
    renderList(position);
  };

  const renderDetail = (row: ContractRowVM, wantedTab?: string): void => {
    clearBody();
    viewMode = 'detail';
    selectedContractId = row.contract_id;

    const detail = doc.createElement('section');
    detail.className = 'contracts-workspace';
    detail.setAttribute(CONTRACTS_ROUTE_DETAIL_ATTR, '');
    detail.setAttribute(CONTRACTS_ROUTE_ROW_ID_ATTR, row.contract_id);

    const back = doc.createElement('a');
    back.setAttribute(CONTRACTS_ROUTE_BACK_ATTR, '');
    const parentListTab = listTabForRow(row);
    const listVisit = listReturn?.contractId === row.contract_id ? listReturn : null;
    const historyState = listVisit?.key ? { recuedContractListVisit: listVisit.key } : null;
    back.setAttribute('href', listTabRoute(parentListTab));
    back.textContent = `← Back to ${
      parentListTab === 'built-in'
        ? 'Contracts Recued makes itself'
        : parentListTab === 'customer'
          ? 'Customer contracts'
          : 'Other contracts'
    }`;
    back.addEventListener('click', (event) => {
      if (isModifiedClick(event)) return;
      if (listVisit && !hasContractsInFlightWork()) {
        event.preventDefault();
        if (closingDetail) return;
        // Go through the owned list entry so Forward can reopen the same contract.
        if (view && listVisit.key && view.history.state?.recuedContractListVisit === listVisit.key
          && view.location.hash === contractsHistory.current().hash) {
          try {
            closingDetail = true;
            view.history.back();
            return;
          } catch {
            closingDetail = false;
          }
        }
        contractsHistory.navigate(contractsListAddress(listVisit.tab), { intent: 'replace' });
        restoreContractList(listVisit);
        return;
      }
      pendingListFocusByDocument.set(doc, row.contract_id);
    });
    detail.appendChild(back);

    // A degraded load still opens a targeted contract's DETAIL (self is always
    // synthesized), so surface the non-blocking load error here too — never
    // only on the LIST path.
    if (loadErrorMessage !== null) {
      const note = makeEl(
        doc,
        'p',
        undefined,
        `Recued could not load some of your contracts: ${loadErrorMessage}`,
      );
      note.setAttribute(CONTRACTS_ROUTE_ERROR_ATTR, '');
      detail.appendChild(note);
    }

    // ── R12 header (re-renderable in place) ──
    // The L1 door toggle + Revoke mutate this contract's state, so the header
    // RE-RENDERS itself (`paintHead`) on each write — NOT the whole DETAIL — so
    // the kept-alive tab bodies (the Connect token, the grant panel) survive. The
    // summary is also carried back to the desktop list for an in-page visit.
    let currentRow = row;
    let doorBusy = false;
    let doorBusyType: DoorType | null = null;
    let revokeBusy = false;
    let revokeArmed = false;
    let headError: string | null = null;
    let pendingHeadFocusAttr: string | null = null;
    // D-327 — the in-place limits editor. `null` ⇒ closed. Held here rather
    // than read off the inputs so a header repaint (a door toggle settling)
    // keeps what the owner typed.
    let limitsDraft: { cap: string; period: UsageCapPeriod; expiry: string } | null = null;
    let limitsBusy = false;
    let limitsError: string | null = null;

    // Only ordinary contracts expose generic door and revoke controls.
    // Seller templates use this detail strictly for grant authoring; Seller
    // owns their door/tier lifecycle. Derived anonymous doors open this detail
    // for grants, while Reception/Webhooks retain their lifecycle controls.
    // Keep the edit predicate a function of currentRow so a server echo cannot
    // leave stale controls alive after a door update.
    const canEditDoors = (): boolean =>
      !currentRow.is_self
      && !isCustomerTemplateRow(currentRow)
      && anonymousDoorType(currentRow) === null
      && opts.grantSetDoorTypesCaller !== undefined;
    const canRevoke =
      !currentRow.is_self
      && !isCustomerTemplateRow(currentRow)
      && anonymousDoorType(currentRow) === null
      && opts.contractsRevokeCaller !== undefined;

    // D-327 — the same ordinary-agreement predicate as the door controls; a
    // revoked agreement's limits are moot (revocation is final).
    const canEditLimits = (): boolean =>
      !currentRow.is_self
      && !isCustomerTemplateRow(currentRow)
      && anonymousDoorType(currentRow) === null
      && currentRow.lifecycle_state !== 'revoked'
      && opts.grantSetLimitsCaller !== undefined;

    const head = makeEl(doc, 'header', 'contracts-detail-head');
    const identity = makeEl(doc, 'div', 'contracts-detail-identity');
    const meta = makeEl(doc, 'div', 'contracts-detail-meta');
    const facts = makeEl(doc, 'dl', 'contracts-detail-facts');
    const access = makeEl(doc, 'details', 'contracts-detail-access');
    const accessSummary = makeEl(doc, 'summary', 'contracts-detail-disclosure');
    accessSummary.appendChild(makeEl(doc, 'span', undefined, 'Access settings'));
    const accessScope = makeEl(doc, 'span', 'contracts-detail-access-scope');
    accessSummary.appendChild(accessScope);
    const accessBody = makeEl(doc, 'div', 'contracts-detail-access-body');
    access.appendChild(accessSummary);
    access.appendChild(accessBody);
    const actions = makeEl(doc, 'details', 'contracts-detail-actions');
    const actionsSummary = makeEl(doc, 'summary', 'contracts-detail-disclosure', 'Contract actions');
    const actionsBody = makeEl(doc, 'div', 'contracts-detail-actions-body');
    actions.appendChild(actionsSummary);
    actions.appendChild(actionsBody);
    meta.appendChild(facts);
    meta.appendChild(access);
    meta.appendChild(actions);
    head.appendChild(identity);
    head.appendChild(meta);
    let headErrorLine: HTMLElement | null = null;
    let sphereBusy = false;
    const sphereChoices = {
      all: 'All, including unsorted',
      personal: 'Personal only',
      professional: 'Professional only',
      both: 'Personal and professional',
      none: 'None',
    };
    const appendSphereControl = (host: HTMLElement): string | undefined => {
      if (currentRow.is_self || !opts.grantSetReadSpheresCaller) return;
      const label = makeEl(doc, 'label', 'contracts-sphere-access');
      label.appendChild(makeEl(doc, 'span', '', 'Read spheres'));
      const select = doc.createElement('select');
      select.setAttribute('aria-label', 'Read spheres');
      select.disabled = sphereBusy || currentRow.lifecycle_state !== 'active';
      for (const [value, text] of Object.entries(sphereChoices)) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        select.appendChild(option);
      }
      const selection = currentRow.read_spheres === undefined ? 'all' : currentRow.read_spheres.length === 0 ? 'none'
        : currentRow.read_spheres.length === 2 ? 'both' : currentRow.read_spheres[0]!;
      select.value = selection;
      select.addEventListener('change', async () => {
        if (sphereBusy) return;
        const ownedFocus = doc.activeElement === select;
        const value = select.value;
        const spheres: import('@recued/contracts').Sphere[] | null = value === 'all' ? null : value === 'both' ? ['personal', 'professional']
          : value === 'none' ? [] : [value as import('@recued/contracts').Sphere];
        sphereBusy = true; select.disabled = true; headError = null;
        try {
          const updated = await opts.grantSetReadSpheresCaller!({ contract_id: currentRow.contract_id, read_spheres: spheres });
          if (disposed) return;
          const next = { ...currentRow }; delete (next as { read_spheres?: unknown }).read_spheres;
          currentRow = { ...next, ...(updated.read_spheres !== undefined ? { read_spheres: updated.read_spheres } : {}) };
        } catch (error) { if (!disposed) headError = `Recued could not change sphere access: ${errMessage(error)}`; }
        finally { sphereBusy = false; if (!disposed) {
          const restore = ownedFocus && (doc.activeElement === doc.body || doc.activeElement === select);
          paintHead(); if (restore) (head.querySelector('[aria-label="Read spheres"]') as HTMLElement | null)?.focus();
        } }
      });
      label.appendChild(select); host.appendChild(label);
      host.appendChild(makeEl(doc, 'span', 'contracts-sphere-hint', 'Choosing a sphere withholds unsorted items. All also exposes unsorted items. Source grants still apply. Readers without item filtering refuse; use the situation tool or local work reads for scoped records.'));
      return sphereChoices[selection];
    };
    let detailHeading: HTMLElement | null = null;

    /** Toggle one L1 door type via `setDoorTypes`, then reconcile `currentRow`
     *  from the authoritative response. Refuses to empty the backed set (a door
     *  must back ≥1 type). */
    const runSetDoor = async (doorType: DoorType): Promise<void> => {
      const setter = opts.grantSetDoorTypesCaller;
      if (setter === undefined || doorBusy) return;
      const next = nextDoorTypes(currentRow.door_types, doorType);
      if (next === null) return; // would back nothing — a door must back ≥1 type.
      doorBusy = true;
      doorBusyType = doorType;
      headError = null;
      const releaseOwnership = beginRouteOwnedMutation();
      paintHead();
      try {
        const updated = await setter({
          contract_id: currentRow.contract_id,
          door_types: next,
        });
        if (disposed) return;
        // Reflect the new backed set: prefer the server's echo, else the `next`
        // we asked for. A wildcard "backs all" is sent as `[]`, which a server
        // may echo as an OMITTED `door_types` — falling back to `next` keeps the
        // toggle from preserving the stale subset.
        currentRow = { ...currentRow, door_types: updated.door_types ?? next };
      } catch (err) {
        if (disposed) return;
        headError = `Recued could not change the door: ${errMessage(err)}`;
      } finally {
        doorBusy = false;
        doorBusyType = null;
        releaseOwnership();
        if (!disposed) paintHead();
      }
    };

    /** Revoke this contract (commit of the 2-stage confirm). The rpc is
     *  authoritative for the state now, so flip `currentRow` to revoked — the
     *  pill reads Revoked and the door/revoke controls drop on `paintHead`. */
    const runRevoke = async (): Promise<void> => {
      const revoke = opts.contractsRevokeCaller;
      if (revoke === undefined || revokeBusy) return;
      revokeBusy = true;
      revokeArmed = false;
      headError = null;
      const releaseOwnership = beginRouteOwnedMutation();
      paintHead();
      try {
        const revoked = await revoke({ contract_id: currentRow.contract_id });
        if (disposed) return;
        currentRow = { ...currentRow, lifecycle_state: revoked.lifecycle_state };
        void approvalAheadBar?.refresh();
      } catch (err) {
        if (disposed) return;
        headError = `Recued could not turn it off: ${errMessage(err)}`;
      } finally {
        revokeBusy = false;
        releaseOwnership();
        if (!disposed) paintHead();
      }
    };

    const saveLimits = async (): Promise<void> => {
      const setter = opts.grantSetLimitsCaller;
      if (setter === undefined || limitsDraft === null || limitsBusy) return;
      const capRaw = limitsDraft.cap.trim();
      let max_uses: number | null = null;
      if (capRaw.length > 0) {
        const cap = Number(capRaw);
        if (!Number.isInteger(cap) || cap <= 0) {
          limitsError = 'The limit has to be a whole number above zero.';
          pendingHeadFocusAttr = CONTRACTS_ROUTE_LIMITS_CAP_ATTR;
          paintHead();
          return;
        }
        max_uses = cap;
      }
      const expiryRaw = limitsDraft.expiry.trim();
      let expiry_at: number | null = null;
      if (expiryRaw.length > 0) {
        const parsed = Date.parse(expiryRaw);
        if (Number.isNaN(parsed)) {
          limitsError = 'Type a real end date.';
          pendingHeadFocusAttr = CONTRACTS_ROUTE_LIMITS_EXPIRY_ATTR;
          paintHead();
          return;
        }
        expiry_at = parsed;
      }
      limitsBusy = true;
      limitsError = null;
      const releaseOwnership = beginRouteOwnedMutation();
      paintHead();
      try {
        const view = await setter({
          contract_id: currentRow.contract_id,
          max_uses,
          // A period with no count refills nothing, and the rpc refuses it.
          use_period: max_uses === null ? 'total' : limitsDraft.period,
          expiry_at,
        });
        if (disposed) return;
        currentRow = toRowVM(view);
        limitsDraft = null;
        pendingHeadFocusAttr = CONTRACTS_ROUTE_LIMITS_EDIT_ATTR;
      } catch (err) {
        if (disposed) return;
        limitsError = `Recued could not change the limits: ${errMessage(err)}`;
      } finally {
        limitsBusy = false;
        releaseOwnership();
        if (!disposed) paintHead();
      }
    };

    const appendLimitsControl = (host: HTMLElement): void => {
      if (limitsDraft === null) {
        const open = makeEl(doc, 'button', 'contracts-link contracts-action-icon');
        open.innerHTML = renderActionLabel('rename', 'Change limits');
        open.setAttribute('type', 'button');
        open.setAttribute(CONTRACTS_ROUTE_LIMITS_EDIT_ATTR, '');
        open.addEventListener('click', () => {
          limitsDraft = {
            cap: currentRow.max_uses !== undefined ? String(currentRow.max_uses) : '',
            period: contractUsePeriod(currentRow),
            expiry: currentRow.expiry_at !== undefined ? toDateTimeLocalValue(currentRow.expiry_at) : '',
          };
          limitsError = null;
          pendingHeadFocusAttr = CONTRACTS_ROUTE_LIMITS_CAP_ATTR;
          paintHead();
        });
        host.appendChild(open);
        return;
      }
      const draft = limitsDraft;
      const form = makeEl(doc, 'div', 'contracts-limits-form');
      form.setAttribute(CONTRACTS_ROUTE_LIMITS_FORM_ATTR, '');
      form.setAttribute('role', 'group');
      form.setAttribute('aria-label', 'Change limits');
      const capField = makeEl(doc, 'label', 'contracts-new-field');
      capField.appendChild(makeEl(doc, 'span', undefined, 'Use limit, if you want one'));
      const cap = makeEl(doc, 'input');
      cap.setAttribute('type', 'number');
      cap.setAttribute('min', '1');
      cap.setAttribute('placeholder', 'unlimited');
      cap.setAttribute(CONTRACTS_ROUTE_LIMITS_CAP_ATTR, '');
      cap.value = draft.cap;
      cap.addEventListener('input', () => { draft.cap = cap.value; });
      capField.appendChild(cap);
      const period = makeEl(doc, 'select');
      period.setAttribute(CONTRACTS_ROUTE_LIMITS_PERIOD_ATTR, '');
      period.setAttribute('aria-label', 'How often the limit refills');
      for (const p of USAGE_CAP_PERIODS) {
        const option = makeEl(doc, 'option', undefined, USAGE_CAP_PERIOD_OPTION_LABEL[p]);
        option.setAttribute('value', p);
        period.appendChild(option);
      }
      (period as unknown as { value: string }).value = draft.period;
      period.addEventListener('change', () => {
        const value = (period as unknown as { value: string }).value;
        if (isUsageCapPeriod(value)) draft.period = value;
      });
      capField.appendChild(period);
      form.appendChild(capField);
      const expiryField = makeEl(doc, 'label', 'contracts-new-field');
      expiryField.appendChild(makeEl(doc, 'span', undefined, 'Ends, if you want it to'));
      const expiry = makeEl(doc, 'input');
      expiry.setAttribute('type', 'datetime-local');
      expiry.setAttribute(CONTRACTS_ROUTE_LIMITS_EXPIRY_ATTR, '');
      expiry.value = draft.expiry;
      expiry.addEventListener('input', () => { draft.expiry = expiry.value; });
      expiryField.appendChild(expiry);
      form.appendChild(expiryField);
      form.appendChild(makeEl(
        doc,
        'p',
        'contracts-section-copy',
        'A new limit starts its count again. Changing only the end date keeps the uses already made.',
      ));
      const actions = makeEl(doc, 'div', 'contracts-revoke-wrap');
      const save = makeEl(doc, 'button', 'contracts-action-icon');
      save.innerHTML = renderActionLabel('save', limitsBusy ? 'Saving…' : 'Save limits');
      save.setAttribute('type', 'button');
      save.setAttribute(CONTRACTS_ROUTE_LIMITS_SAVE_ATTR, '');
      if (limitsBusy) {
        save.setAttribute('aria-disabled', 'true');
        save.setAttribute('aria-busy', 'true');
      } else {
        save.addEventListener('click', () => { void saveLimits(); });
      }
      actions.appendChild(save);
      const cancel = makeEl(doc, 'button', undefined, 'Cancel');
      cancel.setAttribute('type', 'button');
      cancel.setAttribute(CONTRACTS_ROUTE_LIMITS_CANCEL_ATTR, '');
      if (!limitsBusy) {
        cancel.addEventListener('click', () => {
          limitsDraft = null;
          limitsError = null;
          pendingHeadFocusAttr = CONTRACTS_ROUTE_LIMITS_EDIT_ATTR;
          paintHead();
        });
      }
      actions.appendChild(cancel);
      form.appendChild(actions);
      if (limitsError !== null) {
        const line = makeEl(doc, 'p', undefined, limitsError);
        line.setAttribute(CONTRACTS_ROUTE_LIMITS_ERROR_ATTR, '');
        line.setAttribute('role', 'alert');
        form.appendChild(line);
      }
      host.appendChild(form);
    };

    const appendDoorControls = (host: HTMLElement): void => {
      const wrap = makeEl(doc, 'span', 'contracts-door');
      wrap.appendChild(makeEl(doc, 'span', 'contracts-door-label', 'Door'));
      const backedCount = backedDoorTypes(currentRow.door_types).length;
      let anyLocked = false;
      // SHOWN_DOOR_TYPES, not DOOR_TYPES — the same rule the slice-1c note
      // above documents for the toggle MATH. Rendering reception/webhook
      // checkboxes here handed a human a control that either narrowed a
      // wildcard ordinary contract behind their back or (on a derived door, now
      // unreachable via `canEditDoors`) replaced its door-class binding.
      for (const dt of SHOWN_DOOR_TYPES) {
        const backed = doorTypeBacked(currentRow.door_types, dt);
        const label = makeEl(doc, 'label', 'contracts-door-toggle');
        label.setAttribute(CONTRACTS_ROUTE_DOOR_TOGGLE_ATTR, '');
        label.setAttribute('data-door', dt);
        label.setAttribute('data-backed', backed ? 'true' : 'false');
        const input = doc.createElement('input');
        input.setAttribute('type', 'checkbox');
        input.setAttribute('data-door', dt);
        input.checked = backed;
        // Lock the only-backed type (un-backing it would empty the set; `[]`
        // means wildcard, not "backs nothing"). Disabled while a write runs.
        const lockLast = backed && backedCount === 1;
        if (doorBusy) {
          if (doorBusyType === dt) {
            input.setAttribute('aria-disabled', 'true');
            input.setAttribute('aria-busy', 'true');
          } else {
            input.setAttribute('disabled', '');
          }
        } else if (lockLast) {
          input.setAttribute('disabled', '');
          label.setAttribute('title', LAST_DOOR_LOCKED_HINT);
          anyLocked = true;
        } else {
          input.addEventListener('change', () => {
            void runSetDoor(dt);
          });
        }
        label.appendChild(input);
        label.appendChild(
          makeEl(doc, 'span', 'contracts-door-name', DOOR_TYPE_LABELS[dt]),
        );
        wrap.appendChild(label);
      }
      if (anyLocked) {
        wrap.appendChild(makeEl(doc, 'span', 'contracts-door-hint', LAST_DOOR_LOCKED_HINT));
      }
      host.appendChild(wrap);
    };

    const appendRevokeControl = (host: HTMLElement): void => {
      const wrap = makeEl(doc, 'span', 'contracts-revoke-wrap');
      if (revokeBusy) {
        const btn = makeEl(doc, 'button', undefined, 'Revoking…');
        btn.setAttribute('type', 'button');
        btn.setAttribute(CONTRACTS_ROUTE_REVOKE_ATTR, '');
        btn.setAttribute('aria-disabled', 'true');
        btn.setAttribute('aria-busy', 'true');
        wrap.appendChild(btn);
      } else if (revokeArmed) {
        wrap.appendChild(
          makeEl(doc, 'span', 'contracts-revoke-prompt', 'Turn this contract off?'),
        );
        const confirm = makeEl(doc, 'button', undefined, 'Confirm');
        confirm.setAttribute('type', 'button');
        confirm.setAttribute(CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR, '');
        confirm.addEventListener('click', () => {
          pendingHeadFocusAttr = CONTRACTS_ROUTE_REVOKE_ATTR;
          void runRevoke();
        });
        wrap.appendChild(confirm);
        const cancel = makeEl(doc, 'button', undefined, 'Cancel');
        cancel.setAttribute('type', 'button');
        cancel.setAttribute(CONTRACTS_ROUTE_REVOKE_CANCEL_ATTR, '');
        cancel.addEventListener('click', () => {
          pendingHeadFocusAttr = CONTRACTS_ROUTE_REVOKE_ATTR;
          revokeArmed = false;
          paintHead();
        });
        wrap.appendChild(cancel);
      } else {
        const btn = makeEl(doc, 'button', undefined, 'Revoke');
        btn.setAttribute('type', 'button');
        btn.setAttribute(CONTRACTS_ROUTE_REVOKE_ATTR, '');
        btn.addEventListener('click', () => {
          pendingHeadFocusAttr = CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR;
          revokeArmed = true;
          paintHead();
        });
        wrap.appendChild(btn);
      }
      host.appendChild(wrap);
    };

    // A `const` arrow (not a hoisted `function`) so the outer `doc` narrowing
    // carries in; the helpers above reference it only in deferred callbacks (the
    // grant-matrix `renderCell` → `runToggleEntry` forward-ref precedent).
    const paintHead = (): HTMLElement => {
      if (listVisit && selectedContractId === row.contract_id && currentRow !== row
        && currentRow.contract_id === row.contract_id) {
        rows = rows.map((entry) => entry.contract_id === currentRow.contract_id ? currentRow : entry);
        listVisit.rows = rows;
      }
      const headingOwnedFocus = doc.activeElement === detailHeading;
      const activeHeadElement = doc.activeElement as HTMLElement | null;
      const focusedDoorTypeRaw = activeHeadElement?.tagName === 'INPUT'
        ? activeHeadElement.getAttribute('data-door')
        : null;
      const focusedDoorType = focusedDoorTypeRaw !== null
        && SHOWN_DOOR_TYPES.some((doorType) =>
          doorType === focusedDoorTypeRaw)
        ? focusedDoorTypeRaw
        : null;
      const focusedHeadAttr = [
        CONTRACTS_ROUTE_REVOKE_ATTR,
        CONTRACTS_ROUTE_REVOKE_CONFIRM_ATTR,
        CONTRACTS_ROUTE_REVOKE_CANCEL_ATTR,
      ].find((attr) =>
        activeHeadElement !== null
        && activeHeadElement.getAttribute(attr) !== null,
      ) ?? null;
      const requestedHeadFocusAttr = pendingHeadFocusAttr ?? focusedHeadAttr;
      pendingHeadFocusAttr = null;
      clearChildren(identity);
      clearChildren(facts);
      clearChildren(accessBody);
      clearChildren(actionsBody);
      const nextDetailHeading = makeEl(
        doc,
        'h1',
        'contracts-detail-name',
        currentRow.display_name,
      );
      nextDetailHeading.setAttribute(
        CONTRACTS_ROUTE_DETAIL_HEADING_ATTR,
        currentRow.contract_id,
      );
      nextDetailHeading.setAttribute('tabindex', '-1');
      detailHeading = nextDetailHeading;
      identity.appendChild(nextDetailHeading);
      const tags = makeEl(doc, 'div', 'contracts-detail-tags');
      identity.appendChild(tags);
      appendBadgeAndPill(doc, tags, currentRow, false);
      facts.appendChild(makeEl(doc, 'dt', undefined, 'Usage and expiry'));
      facts.appendChild(makeEl(doc, 'dd', 'contracts-detail-limits', limitsSummary(currentRow)));

      const scope = makeEl(doc, 'div', 'contracts-scope-group');
      accessBody.appendChild(scope);
      const scopeLabel = appendSphereControl(scope);
      // L1 door open/close — editable only for an ACTIVE ordinary contract (a non-active
      // door can't dispatch, so its door types are moot).
      const hasDoorControls = canEditDoors() && currentRow.lifecycle_state === 'active';
      if (hasDoorControls) appendDoorControls(accessBody);
      access.hidden = scopeLabel === undefined && !hasDoorControls;
      accessScope.textContent = scopeLabel ?? (hasDoorControls
        ? SHOWN_DOOR_TYPES.filter((type) => doorTypeBacked(currentRow.door_types, type))
          .map((type) => DOOR_TYPE_LABELS[type]).join(' · ')
        : '');

      const actionRow = makeEl(doc, 'div', 'contracts-detail-action-row');
      actionsBody.appendChild(actionRow);
      if (canEditLimits()) appendLimitsControl(limitsDraft === null ? actionRow : actionsBody);
      const activityLink = doc.createElement('a');
      activityLink.className = 'contracts-link';
      activityLink.setAttribute(CONTRACTS_ROUTE_ACTIVITY_LINK_ATTR, '');
      // What this one started, as a recipe's page opens Logs on its runs. The owner's own page opens all of them.
      activityLink.setAttribute('href', currentRow.contract_id === OWNER_CONTRACT_ID
        ? serializeShellRoute('logs')
        : serializeShellRoute('logs', 'contract', currentRow.contract_id));
      activityLink.textContent = 'Recent activity → Log';
      actionRow.appendChild(activityLink);
      // An expired or exhausted ordinary contract can still be revoked.
      if (canRevoke && currentRow.lifecycle_state !== 'revoked') appendRevokeControl(actionRow);
      if (headErrorLine !== null) head.removeChild(headErrorLine);
      headErrorLine = null;
      if (headError !== null) {
        headErrorLine = makeEl(doc, 'p', undefined, headError);
        headErrorLine.setAttribute(CONTRACTS_ROUTE_HEAD_ERROR_ATTR, '');
        headErrorLine.setAttribute('role', 'alert');
        head.appendChild(headErrorLine);
      }
      if (requestedHeadFocusAttr !== null) {
        const nextControl = head.querySelector(
          `[${requestedHeadFocusAttr}]`,
        ) as HTMLElement | null;
        (nextControl ?? nextDetailHeading).focus({ preventScroll: true });
      } else if (focusedDoorType !== null) {
        const nextDoorInput = Array.from(head.querySelectorAll('input')).find(
          (input) => input.getAttribute('data-door') === focusedDoorType,
        ) as HTMLElement | undefined;
        (nextDoorInput ?? nextDetailHeading).focus({ preventScroll: true });
      } else if (headingOwnedFocus) {
        nextDetailHeading.focus({ preventScroll: true });
      }
      return nextDetailHeading;
    };

    detail.appendChild(head);
    const initialDetailHeading = paintHead();

    // D-423 — above the switches: the owner's mail brings sign-in codes, and what this app is told of one.
    if (opts.signInMail !== undefined && isAppContractRow(row) && row.lifecycle_state === 'active') {
      signInMailLine = mountSignInMailLine({
        document: doc, contractId: row.contract_id, callers: opts.signInMail,
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
      detail.appendChild(signInMailLine.root);
    }
    // What it did, its lookups too: also of a contract that ended, where it matters most.
    if (opts.appCalls !== undefined && isAppContractRow(row)) {
      appCallsBlock = mountAppCallsBlock({ document: doc, contractId: row.contract_id, read: opts.appCalls });
      detail.appendChild(appCallsBlock.root);
    }

    // ── tab strip ──
    const tabs = tabsFor(row);
    // The deep-link tab segment (`#contracts/<id>/<tab>`) seeds the landing tab
    // when valid; otherwise the first tab. The new-contract flow lands on
    // `connect` (an ordinary contract's first tab).
    const wantedTabIsValid = wantedTab !== undefined
      && tabs.some((t) => t.id === wantedTab);
    activeTab = wantedTabIsValid ? wantedTab : (tabs[0]?.id ?? null);
    if (wantedTab !== undefined && !wantedTabIsValid) {
      contractsHistory.navigate(contractDetailAddress(
        row.contract_id,
        parentListTab,
      ), { intent: 'replace', state: historyState });
    }
    const tabStrip = makeEl(doc, 'nav', 'contracts-tabs');
    tabStrip.setAttribute('role', 'tablist');
    tabStrip.setAttribute('aria-orientation', 'horizontal');
    tabStrip.setAttribute('aria-label', `${row.display_name} sections`);
    const tabBody = doc.createElement('div');
    tabBody.setAttribute(CONTRACTS_ROUTE_TAB_BODY_ATTR, '');
    tabBody.setAttribute('id', 'recued-contracts-detail-tabpanel');
    tabBody.setAttribute('role', 'tabpanel');

    // The Connect tab's content (this agreement's key + the setup snippets) is
    // built ONCE and kept alive across tab switches — selectTab re-attaches it
    // rather than rebuilding, so a just-created key survives a round-trip to
    // Ops/Entities. Disposed in `clearBody` when the DETAIL is torn down.
    let connectHost: HTMLElement | null = null;
    const ensureConnectHost = (): HTMLElement => {
      if (connectHost !== null) return connectHost;
      const host = doc.createElement('div');
      host.setAttribute(CONTRACTS_ROUTE_CONNECT_HOST_ATTR, '');
      host.appendChild(
        makeEl(
          doc,
          'p',
          'contracts-section-copy',
          'Connect an AI app as this contract: create its key, then paste it into the '
            + 'app with one of the setups below. The app can do only what this contract allows.',
        ),
      );
      if (canMountContractCredential) {
        const panelHost = makeEl(doc, 'div', 'contracts-connect-key');
        host.appendChild(panelHost);
        connectPanel = mountContractKeyPanel({
          host: panelHost,
          document: doc,
          contractId: row.contract_id,
          contractName: row.display_name,
          // ⛔ An older agreement keeps the two-gate model (D-327), so a key made
          // for it would keep its own tool list with nothing on this page to set
          // it. Its existing key can still be turned off.
          createBlockedReason: !isKeyAuthorityContract(row)
            ? 'This contract was made before a contract could hold its own key, so it '
              + 'cannot get a new one. To connect an app, make a new contract.'
            : row.lifecycle_state !== 'active'
              ? 'This contract is off, so it cannot have a key.'
              : null,
          runList: opts.permissionsListInboundTokensCaller as ContractKeyListCaller,
          runIssue: opts.permissionsIssueInboundTokenCaller as ContractKeyIssueCaller,
          runRevoke: opts.permissionsRevokeInboundTokenCaller as ContractKeyRevokeCaller,
          ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
          ...(opts.now !== undefined ? { now: opts.now } : {}),
        });
      }
      const setup = makeEl(doc, 'div', 'contracts-connect-setup');
      const picker = makeEl(doc, 'label', 'contracts-connect-picker');
      const client = doc.createElement('select');
      picker.appendChild(makeEl(doc, 'span', undefined, 'AI app'));
      picker.appendChild(client);
      setup.appendChild(picker);

      const grid = makeEl(doc, 'div', 'contracts-snippet-grid');
      const snippets = buildMcpClientSnippets(opts.serverUrl);
      const cards = snippets.map((snippet) => {
        const option = doc.createElement('option');
        option.value = snippet.id;
        option.textContent = snippet.label;
        client.appendChild(option);
        return appendSnippet(doc, grid, snippet);
      });
      const updateSelection = (): void => {
        for (const card of cards) {
          card.setAttribute('data-selected', String(card.getAttribute(CONTRACTS_ROUTE_SNIPPET_ATTR) === client.value));
        }
      };
      client.value = snippets[0]?.id ?? '';
      updateSelection();
      client.addEventListener('change', updateSelection);
      setup.appendChild(grid);
      host.appendChild(setup);
      if (!canMountContractCredential) {
        const note = makeEl(
          doc,
          'div',
          undefined,
          'This server cannot connect contracts yet.',
        );
        note.setAttribute(CONTRACTS_ROUTE_UNAVAILABLE_ATTR, '');
        host.appendChild(note);
      }
      connectHost = host;
      return host;
    };

    // The Ops + Records tabs share ONE single-contract grant view — it loads
    // the universe + this contract's grant rows once and renders both its
    // `opsRoot` (op grants) + `entitiesRoot` (collection + topic grants). Built
    // ONCE per DETAIL + kept alive across tab switches (the connect-host idiom),
    // so a switch never reloads and a just-toggled cell stays correct. Needs the
    // read + write grant callers; absent ⇒ the tabs fall back to a descriptor.
    const canMountGrants =
      opts.grantReadCaller !== undefined && opts.grantWriteCaller !== undefined;
    const ensureGrantPanel = (): ContractGrantsPanelMount | null => {
      if (!canMountGrants) return null;
      if (detailGrantPanel !== null) return detailGrantPanel;
      detailGrantPanel = mountContractGrantsPanel({
        document: doc,
        contractId: row.contract_id,
        ...(isCustomerTemplateRow(row) || anonymousDoorType(row) !== null
          ? { explicitGrantRowsOnly: true }
          : {}),
        ...(isKeyAuthorityContract(row) ? { keyAgreement: true } : {}),
        ...(isAppContractRow(row) && !isKeyAuthorityContract(row) ? { keyKeepsItsTools: true } : {}),
        runGrantRead: opts.grantReadCaller as GrantReadCaller,
        runGrantWrite: opts.grantWriteCaller as GrantWriteCaller,
        ...(opts.grantCatalogOperationsCaller !== undefined
          ? { runCatalogOperations: opts.grantCatalogOperationsCaller }
          : {}),
        ...(opts.grantRecipeOpUsageCaller !== undefined
          ? { runRecipeOpUsage: opts.grantRecipeOpUsageCaller }
          : {}),
        ...(opts.grantRecipeListCaller !== undefined
          ? { runRecipeList: opts.grantRecipeListCaller }
          : {}),
        ...(opts.grantRegistryDescribeCaller !== undefined
          ? { runRegistryDescribe: opts.grantRegistryDescribeCaller }
          : {}),
        ...(opts.grantCliReachabilityListCaller !== undefined
          ? { runCliReachabilityList: opts.grantCliReachabilityListCaller }
          : {}),
        ...(opts.grantCliReachabilitySetCaller !== undefined
          ? { runCliReachabilitySet: opts.grantCliReachabilitySetCaller }
          : {}),
        ...(opts.operationFilterDebounceMs !== undefined
          ? { operationFilterDebounceMs: opts.operationFilterDebounceMs }
          : {}),
        ...(previewMedia !== undefined ? { recipeFilterMedia: previewMedia } : {}),
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
        // Any switch: the question names those its recipes need and find off.
        // The line about sign-in mail too: it comes up as the switch that opens the owner's mail is turned on.
        onGrantWritten: () => { void approvalAheadBar?.refresh(); void signInMailLine?.refresh(); },
      });
      return detailGrantPanel;
    };
    // D-420 §10 — under the Recipes tab's list, for a contract whose key takes its recipes from it: built once, like the
    // grant view, so a tab switch keeps what it says.
    const ensureApprovalAheadBar = (): ApprovalAheadBarMount | null => {
      if (opts.approvalAhead === undefined || !isAppContractRow(row) || !isKeyAuthorityContract(row) || row.lifecycle_state !== 'active') return null;
      return approvalAheadBar ??= mountApprovalAheadBar({
        document: doc, contractId: row.contract_id, callers: opts.approvalAhead,
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
    };

    const isApp = isAppContractRow(row);
    const permissionCall = isApp ? opts.permissionWorkbenchCall : undefined;
    const permissionHost = permissionCall ? makeEl(doc, 'section', 'contracts-permission-tests') : null;
    const approvalCallers = isApp ? opts.callerPreapprovals : undefined;
    const approvalHost = approvalCallers ? doc.createElement('section') : null;
    const makeDetailPanel = (host: HTMLElement, id: string, label: string) => {
      const button = makeEl(doc, 'button', 'contracts-detail-action', label);
      host.id = id;
      button.type = 'button';
      button.setAttribute('aria-controls', id);
      button.setAttribute('aria-expanded', 'false');
      return { host, button, label };
    };
    const panels = {
      permissions: permissionHost && makeDetailPanel(permissionHost, 'recued-contracts-permission-tests', 'Permission tests'),
      approvals: approvalHost && makeDetailPanel(approvalHost, 'recued-contracts-app-preapprovals', 'Runs without asking'),
    };
    if (panels.permissions) panels.permissions.button.className = 'contracts-detail-action contracts-permission-action';
    if (panels.approvals) panels.approvals.button.hidden = true;
    const toolbar = makeEl(doc, 'div', 'contracts-detail-toolbar');
    toolbar.appendChild(tabStrip);
    type DetailPanel = keyof typeof panels;
    let activeDetailPanel: DetailPanel | null = null;
    let detailReturnScroll: ListScrollPosition | undefined;
    const showsPanelEntry = (button: HTMLButtonElement): boolean => (button.getClientRects?.().length ?? 0) > 0;
    const placeDetailActions = (): void => {
      const opsToolbar = activeTab === 'ops' && activeDetailPanel === null
        ? detailGrantPanel?.opsToolbar
        : undefined;
      const destination = opsToolbar ?? toolbar;
      for (const panel of Object.values(panels)) {
        if (panel && panel.button.parentElement !== destination) destination.appendChild(panel.button);
      }
    };
    const paintDetailActions = (): void => {
      for (const [name, panel] of Object.entries(panels)) {
        if (!panel) continue;
        const open = name === activeDetailPanel;
        panel.button.setAttribute('aria-expanded', String(open));
        panel.button.textContent = open
          ? `Back to ${tabs.find((tab) => tab.id === activeTab)?.label ?? 'grants'}`
          : panel.label;
      }
    };
    const setDetailPanel = (name: DetailPanel | null): void => {
      activeDetailPanel = name;
      if (name === null) detail.removeAttribute('data-recued-contracts-detail-panel');
      else detail.setAttribute('data-recued-contracts-detail-panel', name);
      if (permissionHost) permissionHost.hidden = name !== 'permissions';
      paintDetailActions();
      placeDetailActions();
    };
    const mountPermissionTests = (): void => {
      if (!permissionCall || !permissionHost || permissionHost.hidden || permissionPanel || disposed
        || !body.contains(permissionHost) || selectedContractId !== row.contract_id) return;
      permissionPanel = mountPermissionRegressionPanel({
        host: permissionHost, contractId: row.contract_id, call: permissionCall,
        ...(opts.beginPermissionWork ? { beginWork: opts.beginPermissionWork } : {}),
        onActivated: () => { void detailGrantPanel?.refresh(); },
      });
    };

    const tabButtons: Array<{ id: string; btn: HTMLButtonElement }> = [];
    const selectTab = (id: string, syncAddress = true): void => {
      const openPanel = activeDetailPanel === null ? null : panels[activeDetailPanel];
      const wasReviewing = openPanel !== null && showsPanelEntry(openPanel.button);
      const returnScroll = wasReviewing && id === activeTab ? detailReturnScroll : undefined;
      if (wasReviewing) setDetailPanel(null);
      detailReturnScroll = undefined;
      activeTab = id;
      paintDetailActions();
      if (syncAddress) {
        contractsHistory.navigate(contractDetailAddress(
          row.contract_id,
          parentListTab,
          id,
        ), { intent: 'replace', state: historyState });
      }
      for (const entry of tabButtons) {
        const selected = entry.id === id;
        entry.btn.setAttribute(
          'aria-selected',
          selected ? 'true' : 'false',
        );
        entry.btn.setAttribute('tabindex', selected ? '0' : '-1');
        if (selected) {
          tabBody.setAttribute(
            'aria-labelledby',
            entry.btn.getAttribute('id') ?? '',
          );
        }
      }
      clearChildren(tabBody);
      if (id === 'connect') {
        tabBody.appendChild(ensureConnectHost());
      } else if (id === 'ops' || id === 'entities' || id === 'recipes') {
        const panel = ensureGrantPanel();
        if (panel !== null) {
          tabBody.appendChild(
            id === 'ops'
              ? panel.opsRoot
              : id === 'recipes'
                ? panel.recipesRoot
                : panel.entitiesRoot,
          );
          const bar = id === 'recipes' ? ensureApprovalAheadBar() : null;
          if (bar !== null) tabBody.appendChild(bar.root);
        } else {
          tabBody.appendChild(makeEl(doc, 'p', undefined, tabPlaceholder(id)));
        }
      } else {
        tabBody.appendChild(makeEl(doc, 'p', undefined, tabPlaceholder(id)));
      }
      placeDetailActions();
      if (wasReviewing) {
        if (returnScroll) restoreListScroll(opts.root, returnScroll);
        else tabStrip.scrollIntoView({ block: 'nearest' });
      }
    };

    for (const tab of tabs) {
      const btn = doc.createElement('button');
      btn.setAttribute('type', 'button');
      btn.setAttribute(CONTRACTS_ROUTE_TAB_ATTR, '');
      btn.setAttribute('data-tab', tab.id);
      btn.setAttribute('role', 'tab');
      btn.setAttribute('id', `recued-contracts-detail-tab-${tab.id}`);
      btn.setAttribute('aria-controls', 'recued-contracts-detail-tabpanel');
      btn.textContent = tab.label;
      btn.addEventListener('click', () => selectTab(tab.id));
      btn.addEventListener('keydown', (event) => {
        const currentIndex = tabButtons.findIndex((entry) => entry.id === tab.id);
        if (currentIndex < 0) return;
        let nextIndex: number | null = null;
        if (event.key === 'ArrowRight') {
          nextIndex = (currentIndex + 1) % tabButtons.length;
        } else if (event.key === 'ArrowLeft') {
          nextIndex = (currentIndex - 1 + tabButtons.length)
            % tabButtons.length;
        } else if (event.key === 'Home') {
          nextIndex = 0;
        } else if (event.key === 'End') {
          nextIndex = tabButtons.length - 1;
        }
        if (nextIndex === null) return;
        event.preventDefault();
        const next = tabButtons[nextIndex]!;
        selectTab(next.id);
        next.btn.focus();
      });
      tabButtons.push({ id: tab.id, btn });
      tabStrip.appendChild(btn);
    }
    const content = makeEl(doc, 'div', 'contracts-detail-content');
    if (panels.permissions || panels.approvals) {
      for (const name of ['permissions', 'approvals'] as const) {
        const panel = panels[name];
        if (!panel) continue;
        const { button, host } = panel;
        button.addEventListener('click', () => {
          if (disposed || !showsPanelEntry(button) || !body.contains(host)) return;
          if (activeDetailPanel === name) {
            setDetailPanel(null);
            button.focus({ preventScroll: detailReturnScroll !== undefined });
            restoreListScroll(opts.root, detailReturnScroll);
            detailReturnScroll = undefined;
            return;
          }
          if (activeDetailPanel === null) detailReturnScroll = readListScroll(opts.root);
          setDetailPanel(name);
          if (name === 'permissions') mountPermissionTests();
          host.scrollIntoView({ block: 'start', inline: 'nearest' });
          if (name === 'permissions') permissionPanel?.focusHeading();
          else host.focus({ preventScroll: true });
        });
        toolbar.appendChild(button);
      }
      content.appendChild(toolbar);
    } else {
      content.appendChild(tabStrip);
    }
    content.appendChild(tabBody);
    detail.appendChild(content);
    if (activeTab !== null) selectTab(activeTab, false);

    if (approvalHost && approvalCallers && panels.approvals) {
      const { button, label } = panels.approvals;
      approvalHost.setAttribute(CONTRACTS_ROUTE_APP_PREAPPROVALS_ATTR, '');
      approvalHost.setAttribute('aria-label', label);
      approvalHost.tabIndex = -1;
      approvalHost.hidden = true;
      appPreapprovalPanel = mountCallerPreapprovalPanel({
        host: approvalHost,
        document: doc,
        callers: approvalCallers,
        only: { contract_id: row.contract_id },
        endAll: true,
        heading: label,
        intro: 'Recipes this app runs without asking you, because you answered “Always”. Stop allowing one and it asks '
          + 'again from then on.',
        onVisibilityChange: (visible) => {
          const focused = doc.activeElement;
          const wasReviewing = !visible && activeDetailPanel === 'approvals';
          const wasDesktop = wasReviewing && showsPanelEntry(button);
          button.hidden = !visible;
          if (wasReviewing) setDetailPanel(null);
          if (!visible && (focused === button
            || (wasDesktop && (focused === doc.body || approvalHost.contains(focused))))) {
            tabButtons.find((entry) => entry.id === activeTab)?.btn.focus({ preventScroll: detailReturnScroll !== undefined });
          }
          if (wasReviewing) {
            restoreListScroll(opts.root, detailReturnScroll);
            detailReturnScroll = undefined;
          }
        },
        ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
      });
      detail.appendChild(approvalHost);
    }

    if (permissionHost) {
      permissionHost.setAttribute('aria-label', 'Permission tests');
      permissionHost.hidden = true;
      detail.appendChild(permissionHost);
    }
    onDetailViewportChange = () => {
      const panel = activeDetailPanel === null ? null : panels[activeDetailPanel];
      if (panel === null) return;
      if (!showsPanelEntry(panel.button)) detailReturnScroll = undefined;
      const focused = doc.activeElement;
      if (focused && panel.host.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
    };

    body.appendChild(detail);
    // Exact contract navigation is asynchronous: the activating list row is
    // gone by the time the detail resolves. Move focus to the new page-level
    // subject so keyboard and screen-reader users do not fall back to <body>.
    initialDetailHeading.focus();
  };

  const navigateDeepLinkAfterLeave = (hash: string): boolean => {
    const visit = listReturn;
    if (!visit?.key || disposed || listPageBusy || hasContractsInFlightWork()) return false;
    if (viewMode === 'detail' && selectedContractId === visit.contractId && hash === visit.listHash) {
      contractsHistory.adopt({ ...contractsListAddress(visit.tab), hash });
      restoreContractList(visit);
      return true;
    }
    if (viewMode !== 'list' || contractsHistory.current().hash !== visit.listHash
      || view?.history.state?.recuedContractListVisit !== visit.key) return false;
    const destination = parseContractsAddress(parseShellRoute(hash));
    if (destination?.kind !== 'detail' || destination.contractId !== visit.contractId) return false;
    const row = findContractOnPage(visit.rows, visit.tab, visit.contractId);
    if (row === undefined) return false;
    const detail = contractDetailAddress(row.contract_id, visit.tab, destination.tab);
    if (detail.hash !== hash) return false;
    contractsHistory.adopt(detail);
    rows = visit.rows;
    renderDetail(row, destination.tab ?? undefined);
    return true;
  };

  const onPreviewViewportChange = (): void => {
    if (disposed) return;
    if (viewMode === 'detail') onDetailViewportChange?.();
    if (viewMode !== 'list') return;
    const pane = body.querySelector(`[${CONTRACTS_PREVIEW_ATTR}]`);
    const leavingPreview = !canPreview() && pane?.contains(doc.activeElement);
    positionSelfRow();
    paintContractPreview();
    const workspace = body.querySelector(`[${CONTRACTS_INVENTORY_WORKSPACE_OPEN_ATTR}]`);
    const editor = body.querySelector(`[${CONTRACTS_ROUTE_NEW_FORM_ATTR}]`);
    const focused = doc.activeElement;
    if (focused && (workspace?.contains(focused) || editor?.contains(focused))) {
      focused.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    if (leavingPreview && previewedContractId !== null) {
      const row = findInventoryRow(previewedContractId);
      focusListTarget(row);
      row?.scrollIntoView?.({ block: 'nearest' });
    }
  };
  previewMedia?.addEventListener?.('change', onPreviewViewportChange);

  // ── initial loading placeholder ──
  const loading = makeEl(doc, 'p', undefined, 'Loading your contracts…');
  loading.setAttribute(CONTRACTS_ROUTE_LOADING_ATTR, '');
  body.appendChild(loading);

  const requestListPage = async (cursor?: string): Promise<void> => {
    if (opts.contractsListCaller === undefined) {
      rows = [];
      nextListCursor = null;
      totalContractsOnTab = 0;
      return;
    }
    const request: ContractListRequest = activeListTab === 'built-in'
      ? {
          grant_kind: 'standing',
          derived_doors_only: true,
          limit: CONTRACTS_ROUTE_PAGE_SIZE,
          ...(cursor !== undefined ? { cursor } : {}),
        }
      : activeListTab === 'customer'
        ? {
            grant_kind: 'customer_template',
            limit: CONTRACTS_ROUTE_PAGE_SIZE,
            ...(cursor !== undefined ? { cursor } : {}),
          }
        : {
            grant_kind: 'standing',
            exclude_derived_doors: true,
            limit: CONTRACTS_ROUTE_PAGE_SIZE,
            ...(cursor !== undefined ? { cursor } : {}),
          };
    const response = await opts.contractsListCaller(request);
    // Defense in depth for older/fake callers that ignore the new request:
    // Built-in receives only server-derived public doors, Customer only editable
    // templates, and Others only human-authored standing contracts.
    const visibleRows = response.contracts.filter((contract) =>
      activeListTab === 'built-in'
        ? isStandingContractDefinition(contract)
          && derivedDoorType(contract.door_types) !== null
        : activeListTab === 'customer'
          ? contract.grant_kind === 'customer_template'
          : isStandingContractDefinition(contract)
            && derivedDoorType(contract.door_types) === null);
    rows = visibleRows.map(toRowVM);
    nextListCursor = response.next_cursor ?? null;
    totalContractsOnTab = response.total ?? visibleRows.length;
  };

  const loadListPage = async (
    cursor: string | undefined,
    direction: 'next' | 'previous',
  ): Promise<void> => {
    if (listPageBusy || newContractEditor?.pending() || callerPreapprovalPanel?.pending()) return;
    listPageBusy = true;
    pendingPageFocus = direction;
    const roster = canPreview() ? inventoryList() : null;
    const rosterScroll = roster ? readListScroll(roster) : undefined;
    const pageScroll = readListScroll(opts.root);
    // Keep the current inventory and its ambient proposal panels mounted while
    // the next page is in flight. Replacing the whole list here detached the
    // focused pager and restarted supporting reads before the page even settled.
    markPageRequestBusy(direction);
    try {
      await requestListPage(cursor);
      if (disposed) return;
      if (direction === 'next') {
        previousListCursors = [...previousListCursors, currentListCursor];
      } else {
        previousListCursors = previousListCursors.slice(0, -1);
      }
      currentListCursor = cursor;
      if (previewedContractId !== OWNER_CONTRACT_ID) previewedContractId = null;
      loadErrorMessage = null;
    } catch (err) {
      if (disposed) return;
      loadErrorMessage = errMessage(err);
    } finally {
      listPageBusy = false;
      if (!disposed) {
        renderList();
        if (loadErrorMessage !== null) {
          restoreListScroll(opts.root, pageScroll);
          const list = canPreview() ? inventoryList() : null;
          if (list) restoreListScroll(list, rosterScroll);
        }
      }
    }
  };

  const loadDetailTarget = async (
    contractId: string,
  ): Promise<ContractRowVM | null> => {
    if (contractId === OWNER_CONTRACT_ID) return SELF_ROW;
    if (opts.contractsListCaller === undefined) return null;
    const response = await opts.contractsListCaller({ contract_id: contractId });
    const contract = response.contracts.find((row) => row.contract_id === contractId);
    if (
      contract === undefined
      || !(
        isStandingContractDefinition(contract)
        || contract.grant_kind === 'customer_template'
      )
    ) {
      return null;
    }
    return toRowVM(contract);
  };

  const initialLoad = (async (): Promise<void> => {
    try {
      if (initialContractId !== undefined) {
        const target = await loadDetailTarget(initialContractId);
        if (disposed) return;
        if (target !== null) {
          contractsHistory.adopt(contractDetailAddress(
            target.contract_id,
            listTabForRow(target),
            initialContractTab,
          ));
          renderDetail(target, initialContractTab);
          return;
        }
        const fallbackAddress = contractsListAddress(activeListTab);
        const fallbackCommit = contractsHistory.navigate(fallbackAddress, {
          intent: 'replace',
        });
        if (!fallbackCommit.committed) contractsHistory.adopt(fallbackAddress);
      }
      await requestListPage();
      if (disposed) return;
      currentListCursor = undefined;
      previousListCursors = [];
      previewedContractId = null;
      renderList();
    } catch (err) {
      if (disposed) return;
      rows = [];
      nextListCursor = null;
      totalContractsOnTab = 0;
      loadErrorMessage = errMessage(err);
      renderList();
    }
  })();

  const retryRecoveryContext = async (): Promise<void> => {
    if (disposed || listPageBusy || newContractEditor?.pending() || callerPreapprovalPanel?.pending()) return;
    listPageBusy = true;
    loadErrorMessage = null;
    renderList();
    try {
      // Recovery markers retain only the broad Contracts area. Start again at
      // the active category's first page; never infer an old contract id or
      // carry an opaque cursor across server/profile boundaries.
      await requestListPage();
      if (disposed) return;
      currentListCursor = undefined;
      previousListCursors = [];
      loadErrorMessage = null;
    } catch (err) {
      if (disposed) return;
      rows = [];
      nextListCursor = null;
      totalContractsOnTab = 0;
      loadErrorMessage = errMessage(err);
    } finally {
      listPageBusy = false;
      if (!disposed) renderList();
    }
  };

  return {
    getContracts: () =>
      activeListTab === 'built-in' ? [SELF_ROW, ...rows] : rows,
    getViewMode: () => viewMode,
    getSelectedContractId: () => selectedContractId,
    getRunPageContext: () => {
      const selected = !disposed && viewMode === 'detail' && loadErrorMessage === null
        ? rows.find(row => row.contract_id === selectedContractId) : undefined;
      if (!selected) return null;
      const object = runPageObject('contract', selected.contract_id, { ...selected, name: selected.display_name });
      return { label: object.label, objects: [object] };
    },
    getActiveTab: () => activeTab,
    getListTab: () => activeListTab,
    navigateDeepLinkAfterLeave,
    contractKeyPanel: () => connectPanel,
    rulesPanel: () => rulesPanel,
    contractGrantsPanel: () => detailGrantPanel,
    suggestedRulesPanel: () => suggestedRulesPanel,
    scopedGrantPanel: () => scopedGrantPanel,
    whenLoaded: () => initialLoad,
    hasInFlightWork: hasContractsInFlightWork,
    inFlightWorkPrompt: () =>
      hasContractsInFlightWork()
        ? permissionPanel?.hasUnsavedChanges() ? 'Permission tests have unsaved edits. Leave anyway?' : 'Something is still happening. Leave anyway?'
        : null,
    getRecoveryContextFreshness: () =>
      opts.contractsListCaller !== undefined && loadErrorMessage === null
        ? 'current'
        : 'unavailable',
    ...(opts.contractsListCaller !== undefined
      ? { retryRecoveryContext }
      : {}),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      previewMedia?.removeEventListener?.('change', onPreviewViewportChange);
      onDetailViewportChange = null;
      closeInventoryWorkspace = null;
      permissionPanel?.dispose(); permissionPanel = null;
      standingTasksPanel?.dispose(); standingTasksPanel = null;
      if (suggestedRulesPanel !== null) {
        suggestedRulesPanel.dispose();
        suggestedRulesPanel = null;
      }
      if (scopedGrantPanel !== null) {
        scopedGrantPanel.dispose();
        scopedGrantPanel = null;
      }
      writeRulesPanel?.dispose(); writeRulesPanel = null;
      chainRulesPanel?.dispose(); chainRulesPanel = null;
      aiLearnedPanel?.dispose(); aiLearnedPanel = null;
      callerPreapprovalPanel?.dispose(); callerPreapprovalPanel = null;
      appPreapprovalPanel?.dispose(); appPreapprovalPanel = null;
      approvalAheadBar?.dispose(); approvalAheadBar = null;
      signInMailLine?.dispose(); signInMailLine = null;
      appCallsBlock?.dispose(); appCallsBlock = null;
      if (connectPanel !== null) {
        connectPanel.dispose();
        connectPanel = null;
      }
      rulesPanel?.dispose(); rulesPanel = null;
      if (detailGrantPanel !== null) {
        detailGrantPanel.dispose();
        detailGrantPanel = null;
      }
      try {
        opts.root.removeChild(routeRoot);
      } catch {
        routeRoot.remove();
      }
    },
  };
};
