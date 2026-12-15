/** D-410 ruling 17, part 4c (the owner, 2026-12-05: "Pin only") — `recued_saveRecipe` saves for no caller the MCP door
 *  admits, so it cannot let an AI automation's records start one of the owner's recipes without the warning the app
 *  gives before every other change that can (§6.1).
 *
 *  Every caller past the door's bearer check (a missing or unknown bearer is a 401 before dispatch:
 *  `ports-mcp-handler.test.ts`) carries a token id, and a token id is an AI app's: under its trust a write asks, which a
 *  direct tool call cannot wait for, so the save is refused before its body runs, whatever the owner set for the tool.
 *  Only a call with no token id saves, and no door makes one: since D-228.1 a stdio client carries a contract or
 *  nothing, and D-411 slice 5 made `recued --mcp` a pipe that carries a contract key.
 *
 *  ⛔ If a case here fails, the door now lets the save run. Before it does, the save must ask the owner first when it
 *  would let an AI automation's records start a recipe: the gate built for that (the app's warning in its words, a
 *  value bound to the warning shown, "Ask me first" through the granter) is parked on the local branch
 *  `parked/d-410-ruling-17-mcp-save-gate`, and the spec (§12, part 4c) says what it does. */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MCP_INBOUND_TOKEN_PREFIX, type McpInboundTokenRecord, type RecipeDefinition } from '@recued/contracts';
import { composeMcpHttpTransport } from '../composition/bin/wire-mcp-http-transport.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const RECIPE = {
  recipe_id: 'pinned-save', version: 1, ttl: 60,
  metadata: {
    name: 'Pinned save', description: 'A recipe an AI app tries to save.', author: 'someone', supported_platforms: ['test'],
  },
  variables: {}, event_triggers: [{ event: 'data.work.task.item.created' }], prefetch_steps: [],
  steps: [{ id: 'msg', transform: 'template', template: 'hi' }],
  output: { sidebar: [{ type: 'text', source: 'step.msg' }] },
} as RecipeDefinition;

/** The owner's canonical CLI bearer, as the door resolves it. */
const CLI_TOKEN_ID = 'A'.repeat(16);
const CLI_BEARER = `${CLI_TOKEN_ID}.${'B'.repeat(44)}`;
const CLI_RECORD = {
  token_id: CLI_TOKEN_ID, client_kind: 'cli', client_label: 'CLI', issued_at: 1_000, last_used_at: null, revoked_at: null,
  revocation_reason: null, metadata: null,
};
/** A contract key whose contract grants the save: what `recued --mcp` pipes, by its own key or the one saved for its app. */
const KEY: McpInboundTokenRecord = {
  token_id: 'app-key-1', bearer_hash: 'hash', label: 'Claude Code', created_at: 1_000, revoked_at: null,
  grants: { recued_saveRecipe: true }, concurrency_tier: 3, chat_mode: null, contract_id: 'ct_app', updated_at: 1_000,
};
const KEY_BEARER = `${MCP_INBOUND_TOKEN_PREFIX}appKeyBearer123`;

const door = () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-save-closed-'));
  dirs.push(dir);
  const store = createRecipeStore(dir, new Database(':memory:'));
  const executeDeps = {
    recipeStore: store,
    executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {},
    // The app's contract is live and open to the mcp door, and a call it admits is metered: a save the door let through
    // would be made, so a case below that fails shows it made, not a fixture that could not make it.
    contractOverlay: {
      isContractLive: () => true, permitsDoorType: () => true, shouldMeterUse: () => false, recordUse: () => {},
    },
  } as unknown as ExecuteHandlerDeps;
  const bundle = composeMcpHttpTransport({
    executeDeps,
    vaultStore: undefined,
    housekeepingStateStore: undefined,
    internalRegistry: undefined,
    clientTokens: { verify: async () => ({ ok: true, record: CLI_RECORD }), touch: () => {} } as never,
    inboundTokenStore: {
      verifyBearer: ({ bearer }: { bearer: string }) => (bearer === KEY_BEARER ? KEY : null),
      getTokenById: (token_id: string) => (token_id === KEY.token_id ? KEY : null),
    } as never,
  })!;
  return { store, bundle };
};

const saveThrough = async (dispatch: (envelope: unknown, token?: string) => Promise<unknown>, bearer: string) =>
  await dispatch({ jsonrpc: '2.0', id: 'save', method: 'tools/call',
    params: { name: 'recued_saveRecipe', arguments: { recipe: RECIPE } } }, bearer) as {
    result?: { content: Array<{ text: string }>; isError?: boolean }; error?: { message: string };
  };

/** The door's refusal of a write an AI app's call cannot wait for (`admitMcpDirectDispatch`), as it begins. */
const NEEDS_OWNER = new RegExp('^Tool \'recued_saveRecipe\' needs approval from the owner of this Recued server, '
  + 'and a direct tool call cannot wait for approval');
// The spec: D-410 §12, part 4c (a path in a string would ship in the public tree; a comment is scrubbed).
const REOPENED = 'The MCP door now lets recued_saveRecipe run for this caller. Before it does, the save must ask the owner '
  + 'first when it would let an AI automation\'s records start one of their recipes (D-410 ruling 17, '
  + '§12 part 4c; the gate is parked on the local branch parked/d-410-ruling-17-mcp-save-gate).';

describe('D-410 ruling 17 — recued_saveRecipe saves for no caller the MCP door admits (§12 part 4c; §6.1)', () => {
  type Door = ReturnType<typeof door>;
  it.each([
    ['the owner\'s CLI bearer, on the network door', (d: Door) => saveThrough(d.bundle.mcpHttpDeps.dispatch, CLI_BEARER)],
    ['the owner\'s CLI bearer, on the local door', (d: Door) => saveThrough(d.bundle.localMcpDeps.dispatch, CLI_BEARER)],
    ['an app\'s contract key granting it, on the network door',
      (d: Door) => saveThrough(d.bundle.mcpHttpDeps.dispatch, KEY_BEARER)],
    ['an app\'s contract key, piped to the local door', (d: Door) => saveThrough(d.bundle.localMcpDeps.dispatch, KEY_BEARER)],
    ['the key saved for an app, by its principal on the local door',
      (d: Door) => saveThrough(d.bundle.localMcpDeps.dispatch, d.bundle.localMcpDeps.principalForSavedKey(KEY.token_id))],
  ])('%s: refused before it saves, as a write an AI app\'s call cannot wait for', async (_caller, call) => {
    const d = door();
    const response = await call(d);
    expect({
      error: response.error,
      refused: response.result?.isError === true,
      answer: response.result?.content[0]?.text,
      stored: d.store.getStored(RECIPE.recipe_id) !== null,
    }, REOPENED).toEqual({
      error: undefined,
      refused: true,
      answer: expect.stringMatching(NEEDS_OWNER),
      stored: false,
    });
  });
});
