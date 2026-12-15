/** D-410 slice 6 — the case's lookup (`case.lookup`, spec §6, §15.4): how a case's turn reads its sender's own records.
 *
 *  The turn names a lookup its reach allows, and at most a cursor for the next page. This finds the installed catalog
 *  that holds it and the connection it reads through, and runs the op through the chat's own raw-op dispatch under the
 *  turn's own source, so the catalog gate decides it as it decides every read inside an AI automation: within the reach,
 *  with the query Recued writes from the case's sender, only once the sender passed the sender check, and returning
 *  only the sender's own records (`catalog-gateway.ts`, slice 6 part 1). Nothing here writes a query or filters a
 *  record: there is one place that decides, and it is the gate.
 *
 *  The connection follows D-320's rule for a run that names none (`effectiveSlotDefault`): the one connection set up
 *  for the lookup's catalog, or the pack's stored default among several. The model never chooses it. */
import {
  AI_AUTOMATION_LOOKUP_WORDS,
  SENDER_LOOKUPS,
  aiAutomationLookupNamed,
  aiAutomationTurnReachOf,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type IngredientManifest,
} from '@recued/contracts';

import type { ChatRawOpDispatch } from '../chat-tool-handlers.js';
import { effectiveSlotDefault } from '../pack-connection-outcomes.js';
import { OP_TOOL_PREFIX } from '../raw-op-tool-catalog.js';
import { bindingsForCatalogs } from '../storage/connection-catalog-binding-store.js';

type Scan = Parameters<typeof bindingsForCatalogs>[0] & Parameters<typeof effectiveSlotDefault>[0];

export interface CaseLookupDeps {
  /** An installed catalog, by its slug. */
  readonly manifestOf: (slug: string) => IngredientManifest | undefined;
  /** The contract rows that bind connections to catalogs and hold each pack's default connection. */
  readonly contractScan: () => Scan | undefined;
  /** The connections that are set up: each one with an operation profile. */
  readonly enrolled: () => ReadonlySet<string> | undefined;
  /** The chat's raw-op dispatch: the catalog gate, under the turn's own source. */
  readonly rawOpDispatch: ChatRawOpDispatch;
  /** D-410 slice 7, part 2 — told of a lookup the gate ran, by its name, never what it returned: the turn's reply is
   *  learned by it (ruling 26). Not for one refused, before or at the gate. Never fails the lookup. */
  readonly noteRead?: (lookup: string, ctx: ChatDispatchContext) => void;
}

/** Whether a lookup Recued declares is installed: its catalog holds the op Recued declared, under its own operation id.
 *  The lookup reads nothing otherwise, and an automation's What it does says so (slice 4b, §17.3). */
export const senderLookupInstalled = (
  manifestOf: (slug: string) => IngredientManifest | undefined, operation_id: string,
): boolean => {
  const lookup = SENDER_LOOKUPS[operation_id];
  const manifest = lookup === undefined ? undefined : manifestOf(lookup.catalog_slug);
  return manifest !== undefined && Object.values(manifest.operations ?? {})
    .some((operation) => operation?.operation_id === operation_id);
};

/** The connection a lookup reads through, by D-320's rule for a run that names none; undefined when none is set up, or
 *  several are and the pack chose no default. */
export const caseLookupConnection = (deps: Pick<CaseLookupDeps, 'contractScan' | 'enrolled'>, catalog_slug: string): string | undefined => {
  const scan = deps.contractScan();
  const enrolled = deps.enrolled();
  if (scan === undefined || enrolled === undefined) return undefined;
  return effectiveSlotDefault(scan, [catalog_slug], bindingsForCatalogs(scan, [catalog_slug]), enrolled);
};

/** Run a case's lookup. Its arguments are the ones `prepareCall` checked: a lookup name its reach holds, and a cursor. */
export const runCaseLookup = async (
  deps: CaseLookupDeps, args: unknown, ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  const raw = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  const named = aiAutomationLookupNamed(aiAutomationTurnReachOf(ctx.execution_source)?.reach, raw.lookup);
  if (named === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_LOOKUP_WORDS.unknown };
  const { lookup, operation_id } = named;
  if (!senderLookupInstalled(deps.manifestOf, operation_id) || SENDER_LOOKUPS[operation_id] !== lookup) {
    return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_LOOKUP_WORDS.no_app };
  }
  const connection = caseLookupConnection(deps, lookup.catalog_slug);
  if (connection === undefined) return { ok: false, reason: 'connection_unavailable', detail: AI_AUTOMATION_LOOKUP_WORDS.no_account };
  const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor : undefined;
  const looked = await deps.rawOpDispatch(`${OP_TOOL_PREFIX}${lookup.raw_op_id}`, {
    connection,
    ...(cursor !== undefined ? { [lookup.cursor_arg]: cursor } : {}),
  }, ctx);
  if (looked.ok && deps.noteRead !== undefined) {
    try {
      deps.noteRead(lookup.name, ctx);
    } catch {
      // What the turn read is kept for learning only: a lookup that ran is not failed for it.
    }
  }
  return looked;
};
