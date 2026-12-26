/** D-418 slice 2 — what an AI app can already do through Recued, told from the app's own settings
 *  (D-418 §6). A server is taken out of an app only when the app can reach it this way. */

import type Database from 'better-sqlite3';
import {
  MCP_INBOUND_TOKEN_PREFIX,
  contractPermitsDoorType,
  isContractActive,
  parseOpId,
  type McpInboundTokenRecord,
  type McpTakeOut,
} from '@recued/contracts';

import { createMcpAppKeyStore } from '../mcp-app-keys.js';
import { mcpAppOfStart } from '../mcp-app-name.js';
import { OP_TOOL_PREFIX, type PackToolNames } from '../raw-op-tool-catalog.js';
import type { ChatInboundTokenStore } from '../storage/chat-inbound-token-store.js';
import type { ContractDefinitionStore } from '../storage/contract-definition-store.js';
import type { ContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import type { FoundPlace, FoundServer, findMcpServers } from './scan.js';

/** What this server knows of the keys it gave to apps. */
export interface AppKeys {
  /** The key an app sends. Null when it is not one of this server's, or was revoked. */
  readonly sent: (bearer: string) => McpInboundTokenRecord | null;
  /** The key saved for an app that starts `recued --mcp` with none, by the name it starts it under. */
  readonly saved: (app: string | null) => McpInboundTokenRecord | null;
  /** The packs a contract may use an action of. None when it has ended. */
  readonly packsOf: (contract_id: string) => ReadonlySet<string>;
}

export const createAppKeys = ({ db, tokens, contracts, grants, packToolNames }: {
  readonly db: Database.Database;
  readonly tokens: Pick<ChatInboundTokenStore, 'verifyBearer' | 'getTokenById'>;
  readonly contracts: Pick<ContractDefinitionStore, 'get'>;
  readonly grants: Pick<ContractGrantEntryStore, 'listForContract'>;
  /** A marketplace pack's switch is kept under the id its catalog declares, which does not name the pack. */
  readonly packToolNames?: PackToolNames;
}): AppKeys => {
  const savedKeys = createMcpAppKeyStore(db);
  return {
    sent: bearer => tokens.verifyBearer({ bearer, now: Date.now() }),
    saved: (app) => {
      const key = savedKeys.keyFor(app);
      const record = key === null ? null : tokens.getTokenById(key.token_id);
      return record?.revoked_at === null ? record : null;
    },
    packsOf: (contract_id) => {
      const contract = contracts.get(contract_id);
      if (contract === null || !isContractActive(contract, Date.now()) || !contractPermitsDoorType(contract, 'mcp')) return new Set();
      const names = packToolNames?.();
      const actions = grants.listForContract(contract_id).filter(({ granted }) => granted)
        .flatMap(({ entry_key }) => names?.get(entry_key)?.map(name => name.slice(OP_TOOL_PREFIX.length)) ?? [entry_key]).map(parseOpId);
      return new Set(actions.flatMap(action => (action?.tier === 'pack' ? [action.pack] : [])));
    },
  };
};

type ThroughRecued = Exclude<McpTakeOut, 'project_file'>;

const LEAST_FIRST: readonly ThroughRecued[] = ['no_recued', 'not_shared', 'unsure', 'ready'];

/** What an app gets through one entry for Recued in its settings. */
const throughEntry = ({ entry, keys: { held, from_variables } }: FoundPlace, packs: readonly string[], keys: AppKeys): ThroughRecued => {
  const sent = held.find(({ value }) => value.startsWith(MCP_INBOUND_TOKEN_PREFIX));
  // A key in a variable, or a sign-in that the app keeps somewhere else.
  if (sent === undefined && (from_variables.length > 0 || entry.command === undefined)) return 'unsure';
  const key = sent === undefined ? keys.saved(mcpAppOfStart([...entry.args], { ...entry.env }).app) : keys.sent(sent.value);
  if (key === null) return 'no_recued';
  if (key.contract_id === undefined) return 'unsure';
  const shared = keys.packsOf(key.contract_id);
  return packs.some(pack => shared.has(pack)) ? 'ready' : 'not_shared';
};

/** Where `app` itself has the server: not in a project's own files, which are not the app's to change. */
export const ownPlaces = ({ places }: FoundServer, app: string): FoundPlace[] =>
  places.filter(({ entry }) => entry.app === app && !entry.in_project_files);

/** Whether the server can go from the app's settings. An app that has it in several places has to be able to do without
 *  each of them, and for one project the app may have Recued only there. */
export const takeOutState = (
  { found, app, packs }: { readonly found: FoundServer; readonly app: string; readonly packs: readonly string[] },
  { servers, recued_plugin, plugin_unseen }: Pick<ReturnType<typeof findMcpServers>, 'servers' | 'recued_plugin' | 'plugin_unseen'>,
  keys: AppKeys,
): McpTakeOut => {
  const recued = servers.filter(({ server }) => server.part_of === 'Recued').flatMap(({ places }) => places)
    .filter(({ entry }) => entry.app === app && !entry.off);
  const plugin: ThroughRecued[] = recued_plugin.includes(app) ? ['unsure'] : [];
  const without: ThroughRecued = plugin_unseen.includes(app) ? 'unsure' : 'no_recued';
  const uses = ownPlaces(found, app).map(({ entry: { project } }) => {
    const there = recued.filter(({ entry }) => entry.project === undefined || entry.project === project);
    const ways = [...plugin, ...there.map(place => throughEntry(place, packs, keys))];
    return LEAST_FIRST.findLast(use => ways.includes(use)) ?? without;
  });
  return LEAST_FIRST.find(use => uses.includes(use)) ?? 'project_file';
};
