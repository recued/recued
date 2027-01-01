/** D-437 — `imports.*`: the owner's long imports (`imports/import-service.ts`), from their paired webclient. MCP-reserved.
 *  Running its recipe begins one (`imports/run-door.ts`). */
import { RpcError, type HandlerSlice, type ImportAct, type ServerRpcRegistry } from '@recued/contracts';

import { buildRpcUserExecutionSource } from './execute-handler.js';
import type { ImportSource } from './imports/import-part.js';
import type { Imports } from './imports/import-service.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import type { WsClient } from './ws-server.js';

export interface ImportsRpcDeps {
  readonly imports: Pick<Imports, 'list' | 'act'>;
  readonly clientTokens: Pick<ClientTokenStore, 'get'>;
}

type Methods = Extract<keyof ServerRpcRegistry, `imports.${string}`>;

const invalid = (message = 'Invalid import fields.'): never => { throw new RpcError('bad_request', message, 400); };
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const fields = (raw: unknown, keys: readonly string[]): Record<string, unknown> => {
  const value = raw ?? {};
  return isRecord(value) && Object.keys(value).every((key) => keys.includes(key)) ? value : invalid();
};
const text = (value: unknown): string => (typeof value === 'string' && value !== '' && value.length <= 200 ? value : invalid());
const actOf = (raw: unknown): ImportAct => {
  const { import_id, do: what, ...more } = fields(raw, ['import_id', 'do', 'review_id', 'on_changed']);
  if (what === 'save') {
    if (more.on_changed !== 'keep' && more.on_changed !== 'take') return invalid('Choose what to do with the records that changed.');
    return { import_id: text(import_id), do: what, review_id: text(more.review_id), on_changed: more.on_changed };
  }
  if (Object.keys(more).length > 0 || (what !== 'pause' && what !== 'resume' && what !== 'start_over' && what !== 'try_now' && what !== 'cancel')) return invalid();
  return { import_id: text(import_id), do: what };
};

export const makeImportsHandlers = (deps: ImportsRpcDeps | undefined): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const owned = (client: WsClient): { imports: ImportsRpcDeps['imports']; source: ImportSource } => {
    if (!deps) throw new RpcError('not_configured', 'Imports are unavailable on this server.', 503);
    const token = client.client_token_id ? deps.clientTokens.get(client.client_token_id) : null;
    const instance = client.token_instance_id ?? client.instance_id;
    if (!token || token.client_kind !== 'webclient' || client.client_kind !== 'webclient' || token.revoked_at !== null
      || !instance || token.metadata?.instance_id !== instance) {
      throw new RpcError('unauthorized', 'Open your imports in your paired webclient.', 403);
    }
    return { imports: deps.imports, source: { execution_source: buildRpcUserExecutionSource(client), instance_id: instance, tool_names: [] } };
  };
  return {
    methods: ['imports.list', 'imports.act'],
    handlers: {
      'imports.list': async (raw, client) => {
        const { imports, source } = owned(client), { recipe_id } = fields(raw, ['recipe_id']);
        return { imports: imports.list(recipe_id === undefined ? {} : { recipe_id: text(recipe_id) }, source) };
      },
      'imports.act': async (raw, client) => {
        const { imports, source } = owned(client);
        return { import: imports.act(actOf(raw), source) };
      },
    },
  };
};
