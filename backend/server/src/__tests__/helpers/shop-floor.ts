/** People at the server's own door, such as a shop's staff (D-420): each has a contract with one key, as the owner makes them on the
 *  Contracts page, and calls `/mcp` over HTTP as the shop app does. Nothing between the call and the store is replaced:
 *  a recipe is given to a key through the same check as `contract.grant.write`, and the first change asks the owner. */
import { createServer, type Server } from 'node:http';

import { handleInboundTokenIssue } from '../../chat-handler.js';
import { handleContractGrantWrite } from '../../contract-grant-handler.js';
import { handleRpcExecute } from '../../execute-handler.js';
import { checkAgreementKeyGrant } from '../../key-agreement.js';
import { createMcpPortHandler } from '../../ports/mcp/handler.js';
import { createRateLimiter } from '../../ports/common/rate-limit.js';
import type { WsClient } from '../../ws-server.js';
import { composedServer, type PackByValue } from './composed-server.js';

const listening: Server[] = [];
export const closeShopFloors = async (): Promise<void> => {
  await Promise.all(listening.splice(0).map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); })));
};

/** What one call came to, as the app reads it. `answer` is the first part of the run's output that holds data. */
export interface Reply {
  readonly status: number;
  readonly asked: boolean;
  readonly action_ref?: string;
  readonly ok: boolean;
  readonly errors: readonly string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a recipe's own answer
  readonly answer: any;
  readonly raw: string;
}

const read = (status: number, body: { result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: { message?: string } } | null): Reply => {
  const text = body?.result?.content?.[0]?.text ?? '';
  const run = text.startsWith('{') ? JSON.parse(text) as Record<string, any> : {};
  const parts = (run.output?.render ?? run.result?.output?.render ?? []) as Array<{ data?: unknown }>;
  const answer = parts.map((part) => part.data).find((data) => data !== null && data !== undefined) ?? null;
  const errors = [...(run.errors ?? run.result?.errors ?? []).map((e: { message: string }) => e.message),
    ...(body?.error?.message !== undefined ? [body.error.message] : []), ...(text !== '' && !text.startsWith('{') ? [text] : [])];
  return { status, asked: run.awaiting_approval === true, ...(run.action_ref ? { action_ref: run.action_ref } : {}),
    ok: (run.success ?? run.result?.success) === true, errors, answer, raw: text };
};

/** With these packs installed, in this order. */
export const shopFloor = async (packs: readonly PackByValue[]) => {
  const server = await composedServer(packs);
  for (const { manifest } of packs) await server.install(manifest.slug);
  const { app, execution, ingress, asks, answer } = server;
  const mcp = ingress.mcpHttpDeps!;
  const roomy = () => createRateLimiter({ capacity: 10_000, refill_window_ms: 60_000 });
  const handler = createMcpPortHandler({ verifier: mcp.verifier, dispatch: mcp.dispatch, limiter: roomy(), per_ip_limiter: roomy(),
    ...(mcp.resolveConcurrencyLimit ? { resolve_concurrency_limit: mcp.resolveConcurrencyLimit } : {}) });
  const http = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  listening.push(http);
  const url = `http://127.0.0.1:${(http.address() as { port: number }).port}/mcp`;

  let id = 0;
  const rpc = async (bearer: string, method: string, params: Record<string, unknown>) => {
    // A connection of its own for each call: the server is in this process, and on a busy machine it can end a kept one with a
    // call on it still unread ("other side closed", a full run of 2026-12-23).
    const reply = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${bearer}`, connection: 'close' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    return { status: reply.status, body: (reply.headers.get('content-type') ?? '').includes('json') ? await reply.json() as never : null };
  };
  /** The name an AI or an app calls a recipe by. Reading the whole catalog takes most of a second with a few large packs installed, and a recipe keeps its name, so it is read again only for one
   *  that was not there yet. */
  let names = new Map<string, string>();
  const toolOf = (recipe_id: string): string => {
    // One its author keeps from AIs too: a contract can have it on.
    if (!names.has(recipe_id)) names = new Map(app.internalRegistryRef!.listByTier(2, { hidden: () => true }).map(({ name }) => [name.slice(name.lastIndexOf('/') + 1), name] as const).reverse());
    const found = names.get(recipe_id); if (found === undefined) throw new Error(`no such recipe here: ${recipe_id}`);
    return found;
  };
  /** One switch of a contract, through the server's own check, which refuses what a key may not have. */
  const turn = (contract_id: string, entry_key: string, granted: boolean) => handleContractGrantWrite({ store: execution.grantEntryStore! as never,
    checkKeyGrant: (contract: string, entry: string) => checkAgreementKeyGrant({ definitions: execution.contractDefinitionStore! as never,
      preflight: app.chatDeps!.preflightExternalToolGrant }, contract, entry), recipeTurnedOff: server.approvalAhead.turnedOff } as never,
  { contract_id, entry_key, granted }, { instance_id: 'owner-client' });
  /** Turns recipes on (or off) for a contract. */
  const turnOn = (contract_id: string, recipes: readonly string[], granted = true) => {
    for (const recipe_id of recipes) turn(contract_id, `recipe.${toolOf(recipe_id)}`, granted);
  };
  /** One contract with one key, as the Contracts page makes one for a person or for a screen. */
  const member = async (display_name: string, recipes: readonly string[]) => {
    const { contract_id } = execution.contractDefinitionStore!.mint({ minted_by: 'owner', display_name, scope: {}, key_authority: 'contract' });
    turnOn(contract_id, recipes);
    const key = (await handleInboundTokenIssue(app.chatDeps!, { label: display_name, contract_id, grants: {}, concurrency_tier: 5, chat_mode: null })).bearer_plaintext;
    const call = async (recipe_id: string, args: Record<string, unknown> = {}): Promise<Reply> => {
      const { status, body } = await rpc(key, 'tools/call', { name: toolOf(recipe_id), arguments: args });
      return read(status, body);
    };
    const follow = async (action_ref: string): Promise<Reply> => {
      const { status, body } = await rpc(key, 'tools/call', { name: 'recued_actionStatus', arguments: { action_ref } });
      return read(status, body);
    };
    /** Taps, answers the owner's question with "Always" if there is one, and waits for that run's own answer. */
    const tap = async (recipe_id: string, args: Record<string, unknown> = {}): Promise<Reply> => {
      const before = new Set(asks().map((ask) => ask.ask_id));
      const reply = await call(recipe_id, args);
      if (!reply.asked) return reply;
      const ask = asks().find((each) => !before.has(each.ask_id));
      if (ask === undefined) throw new Error(`${recipe_id} is held and nobody was asked: ${reply.raw}`);
      await answer(ask, 'run_always');
      for (let tries = 0; tries < 200; tries += 1) {
        const now = await follow(reply.action_ref!);
        if (!now.asked && (now.ok || now.errors.length > 0)) return now;
        await new Promise((next) => setTimeout(next, 25));
      }
      throw new Error(`${recipe_id} never finished: ${(await follow(reply.action_ref!)).raw}`);
    };
    const list = async (): Promise<string[]> => {
      const { body } = await rpc(key, 'tools/list', {}) as { body: { result?: { tools?: Array<{ name: string }> } } | null };
      return (body?.result?.tools ?? []).map((tool) => tool.name);
    };
    return { contract_id, key, call, follow, tap, list };
  };
  /** The owner's own run, from their client. */
  const owner = async (recipe_id: string, config: Record<string, unknown> = {}): Promise<Reply> => {
    const run = await handleRpcExecute(execution.executeDeps, { recipe_id, config },
      { instance_id: 'owner-client', client_kind: 'webclient' } as unknown as WsClient) as unknown as Record<string, any>;
    return read(200, { result: { content: [{ text: JSON.stringify(run) }] } });
  };
  return { ...server, url, rpc, toolOf, turn, turnOn, member, owner };
};
