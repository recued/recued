/** Grant-foundation slice 3 (D-187 AMENDMENT `693b7d03`) —
 *  `contract.grant.{read,read_by_entry,write}` rpc handlers (the unified
 *  `(contract × grant)` matrix surface).
 *
 *  Read/write a contract's grant ENTRIES — `<operation_id>` (op admission) |
 *  `data.<collection>` (collection read) | `enrichment.<topic>` (topic read), one
 *  consolidated namespace (the `grant-entry.ts` taxonomy). The two D-174 R22 transpose
 *  UIs read this: `read` = a contract's row, `read_by_entry` = an entry's column. Unlike
 *  the owner-only `mcp.visibility.*` rpc, these key on an arbitrary `contract_id` (a
 *  door, an agent, or the owner contract) — the owner's paired client configures any
 *  contract's grants from Settings.
 *
 *  Channel isolation is the load-bearing invariant: `contract.grant.` is in
 *  `MCP_RESERVED_RPC_PREFIXES`, so a contracted MCP agent can NEVER reach `write` to
 *  widen its own grants (admission would become self-granting). `write` additionally
 *  requires a registered paired client (D-121) as defense in depth.
 *
 *  Reads return the EXPLICIT stored rows only — an entry with no row resolves to its
 *  author default at the gate (the grant resolver), so the UI joins this with the
 *  registry for the effective view (mirroring `mcp.visibility.read` +
 *  `housekeeping.registry.describe`).
 *
 *  Spec: D-187 AMENDMENT block; handover
 *  `handover_grant_foundation_slice3_amended.md`. */

import {
  collectionGrantEntry, INGREDIENT_GRANT_PREFIX, isBodyNumbersMode, isEnrichmentTopic, isReadableCollection,
  isRecipeGrantEntry, isRegisteredKernelOp, KERNEL_GRANT_PREFIX, OWNER_CONTRACT_ID, parseGrantEntry, PRIMITIVE_GRANT_PREFIX,
  primitiveGrantEntry, RpcError, SITUATION_HISTORY_COLLECTIONS, TIER1_TOOL_NAMES,
} from '@recued/contracts';
import type { BodyNumbersMode, HandlerSlice, ServerRpcRegistry } from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';

import type { BodyNumbersSetting } from './body-numbers-setting.js';

import type { ContractGrantEntryStore } from './storage/contract-grant-entry-store.js';
import type { WsClient } from './ws-server.js';

export interface ContractGrantRpcDeps {
  /** The unified `contract_grant`-backed grant store. */
  store: ContractGrantEntryStore;
  /** D-327 — judge a GRANT before it is written, for an agreement that is its
   *  key's whole authority: the check issuance used to run on a key's checklist
   *  (door cost bound, Records exposure, kernel ops kept off doors) now runs on
   *  the agreement row the key reads instead. Throws with the reason to refuse;
   *  returns for every other contract and row. Absent ⇒ no check (tests). */
  checkKeyGrant?: (contract_id: string, entry_key: string) => void;
  /** D-420 §10 — told of each row turned off or cleared, once written: a recipe turned off keeps no "Always" to come back
   *  to (`approval-ahead.ts`). */
  recipeTurnedOff?: (contract_id: string, entry_key: string, granted: false | null) => void;
  /** Optional clock injection. Tests pin the boundary; production falls back to
   *  `Date.now()`. */
  now?: () => number;
  /** D-339 slice 12a — the owner's chats' switch for a Body's numbers. Absent ⇒ its two methods
   *  refuse (`bad_request`), as on a server with no store for it. */
  bodyNumbers?: BodyNumbersSetting;
  /** Where `contract.grant.body_numbers.write` records the owner's choice. Absent ⇒ unrecorded (tests). */
  auditLog?: AuditLogStore;
}

export const handleContractGrantRead = (
  deps: ContractGrantRpcDeps,
  args: { contract_id?: unknown },
): {
  grants: ReadonlyArray<{ entry_key: string; granted: boolean; set_at: number }>;
} => {
  if (typeof args.contract_id !== 'string' || args.contract_id.length === 0) {
    throw new RpcError('bad_request', 'contract.grant.read: contract_id is required');
  }
  // `set_at` is always written by `set`; the `?? 0` only guards a hand-seeded row.
  const grants = deps.store.listForContract(args.contract_id).map((row) => ({
    entry_key: row.entry_key,
    granted: row.granted,
    set_at: row.set_at ?? 0,
  }));
  return { grants };
};

export const handleContractGrantReadByEntry = (
  deps: ContractGrantRpcDeps,
  args: { entry_key?: unknown },
): {
  contracts: ReadonlyArray<{ contract_id: string; granted: boolean; set_at: number }>;
} => {
  if (typeof args.entry_key !== 'string' || args.entry_key.length === 0) {
    throw new RpcError('bad_request', 'contract.grant.read_by_entry: entry_key is required');
  }
  const contracts = deps.store.listForEntry(args.entry_key).map((row) => ({
    contract_id: row.contract_id,
    granted: row.granted,
    set_at: row.set_at ?? 0,
  }));
  return { contracts };
};

/** 2026-12-24 — a switch name that cannot exist, and the one meant if it is plain: undefined for one that does or may. The
 *  names Recued ships (`data.`, `enrichment.`, `core.`, `primitive.`) are known here; an operation of a pack is not, so one
 *  that is not installed is still written, and matches nothing. Found live: `collection.file` for `data.file` was answered
 *  "ok", also when it was turned off, while files stayed readable. */
const noSuchSwitch = (entry_key: string): string | undefined => {
  const entry = parseGrantEntry(entry_key);
  const tools = TIER1_TOOL_NAMES as readonly string[];
  const last = entry_key.split('.').at(-1)!;
  // A tool's or a collection's bare name, or a collection under another word ("collection.file").
  const meant = tools.includes(entry_key) ? primitiveGrantEntry(entry_key)
    : entry_key.split('.').length <= 2 && isReadableCollection(last) ? collectionGrantEntry(last) : undefined;
  const exists = entry.kind === 'collection'
    ? isReadableCollection(entry.value) || (SITUATION_HISTORY_COLLECTIONS as readonly string[]).includes(entry.value)
    : entry.kind === 'topic' ? isEnrichmentTopic(entry.value)
      : entry.kind !== 'op' || entry_key.startsWith(INGREDIENT_GRANT_PREFIX) || entry_key.includes('/') ? true
        : entry_key.startsWith(KERNEL_GRANT_PREFIX) ? isRegisteredKernelOp(entry_key)
          : entry_key.startsWith(PRIMITIVE_GRANT_PREFIX) ? tools.includes(entry_key.slice(PRIMITIVE_GRANT_PREFIX.length))
            : meant === undefined && entry_key.includes('.');
  if (exists) return undefined;
  return `There is no switch called "${entry_key}", so nothing changed.`
    + (meant !== undefined && meant !== entry_key ? ` The one for it is "${meant}".` : '');
};

export const handleContractGrantWrite = (
  deps: ContractGrantRpcDeps,
  args: { contract_id?: unknown; entry_key?: unknown; granted?: unknown },
  caller: { instance_id: string | null } | undefined,
): { ok: true; granted: boolean | null } => {
  // Grant edits require a registered paired client (D-121); the channel-isolation
  // reservation already bars MCP agents, this bars unregistered connections too.
  if (!caller?.instance_id) {
    throw new RpcError(
      'permission_denied',
      'contract.grant.write: requires a paired client (D-121); rpc dispatched from an unregistered connection',
    );
  }
  if (typeof args.contract_id !== 'string' || args.contract_id.length === 0) {
    throw new RpcError('bad_request', 'contract.grant.write: contract_id is required');
  }
  if (typeof args.entry_key !== 'string' || args.entry_key.length === 0) {
    throw new RpcError('bad_request', 'contract.grant.write: entry_key is required');
  }
  // `boolean` (grant/revoke) | `null` (clear). The store is dumb about the taxonomy; whether a
  // pack's operation is installed is the install/seed path's job — a stale entry_key simply never
  // matches at the gate.
  if (args.granted !== null && typeof args.granted !== 'boolean') {
    throw new RpcError(
      'bad_request',
      `contract.grant.write: granted must be a boolean or null (clear); got ${JSON.stringify(args.granted)}`,
    );
  }
  // …but a name that never existed is said, on and off alike. A row already kept (a name an update dropped) can change.
  const unknown = args.granted === null || deps.store.get(args.contract_id, args.entry_key) !== undefined
    ? undefined : noSuchSwitch(args.entry_key);
  if (unknown !== undefined) throw new RpcError('bad_request', unknown);

  if (args.granted === true && deps.checkKeyGrant !== undefined) {
    try {
      deps.checkKeyGrant(args.contract_id, args.entry_key);
    } catch (error) {
      // The owner reads this beside the switch they pressed, so nothing goes before the reason.
      throw new RpcError('bad_request', error instanceof Error ? error.message : String(error));
    }
  }

  const ts = deps.now?.() ?? Date.now();
  if (args.granted === null) deps.store.clear(args.contract_id, args.entry_key);
  else {
    // D-247 D15.1 — the owner's own switch for a recipe, set by hand: no install of its pack undoes it.
    const byHand = args.contract_id === OWNER_CONTRACT_ID && isRecipeGrantEntry(args.entry_key);
    deps.store.set(args.contract_id, args.entry_key, args.granted, ts, undefined, byHand ? 'hand' : undefined);
  }
  if (args.granted !== true) deps.recipeTurnedOff?.(args.contract_id, args.entry_key, args.granted);
  return { ok: true, granted: args.granted };
};

/** D-339 slice 12a — the owner's chats' switch for a Body's numbers, as it stands. */
export const handleBodyNumbersRead = (deps: ContractGrantRpcDeps): { chats: BodyNumbersMode } => {
  if (deps.bodyNumbers === undefined) {
    throw new RpcError('bad_request', 'contract.grant.body_numbers.read: this server cannot store the setting');
  }
  return { chats: deps.bodyNumbers.forChats() };
};

/** D-339 slice 12a — set the owner's chats' switch for a Body's numbers from a Body's page: Off · Ask ·
 *  Allow. Needs a paired client, as a grant's write does; the owner's choice is audited. */
export const handleBodyNumbersWrite = (
  deps: ContractGrantRpcDeps,
  args: { chats?: unknown },
  caller: { instance_id: string | null } | undefined,
): { chats: BodyNumbersMode } => {
  if (!caller?.instance_id) {
    throw new RpcError(
      'permission_denied',
      'contract.grant.body_numbers.write: requires a paired client (D-121); rpc dispatched from an unregistered connection',
    );
  }
  if (!isBodyNumbersMode(args.chats)) {
    throw new RpcError('bad_request', `contract.grant.body_numbers.write: chats must be off, ask or allow; got ${JSON.stringify(args.chats)}`);
  }
  if (deps.bodyNumbers === undefined) {
    throw new RpcError('bad_request', 'contract.grant.body_numbers.write: this server cannot store the setting');
  }
  const before = deps.bodyNumbers.forChats();
  const chats = deps.bodyNumbers.setForChats(args.chats);
  if (deps.auditLog !== undefined) {
    void deps.auditLog.logActivity({
      activity_id: '', timestamp: deps.now?.() ?? Date.now(), action: 'body_numbers_set', target: 'body_numbers',
      detail: JSON.stringify({ chats, before }),
    }).catch(() => {});
  }
  return { chats };
};

type ContractGrantMethods =
  | 'contract.grant.read'
  | 'contract.grant.read_by_entry'
  | 'contract.grant.write'
  | 'contract.grant.body_numbers.read'
  | 'contract.grant.body_numbers.write';

export const makeContractGrantHandlers = (
  deps: ContractGrantRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ContractGrantMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  return {
    methods: ['contract.grant.read', 'contract.grant.read_by_entry', 'contract.grant.write',
      'contract.grant.body_numbers.read', 'contract.grant.body_numbers.write'],
    handlers: {
      'contract.grant.read': async (args) =>
        handleContractGrantRead(deps, args as { contract_id?: unknown }),
      'contract.grant.read_by_entry': async (args) =>
        handleContractGrantReadByEntry(deps, args as { entry_key?: unknown }),
      'contract.grant.write': async (args, client) =>
        handleContractGrantWrite(
          deps,
          args as { contract_id?: unknown; entry_key?: unknown; granted?: unknown },
          client ? { instance_id: client.instance_id ?? null } : undefined,
        ),
      'contract.grant.body_numbers.read': async () => handleBodyNumbersRead(deps),
      'contract.grant.body_numbers.write': async (args, client) =>
        handleBodyNumbersWrite(
          deps,
          args as { chats?: unknown },
          client ? { instance_id: client.instance_id ?? null } : undefined,
        ),
    },
  };
};
