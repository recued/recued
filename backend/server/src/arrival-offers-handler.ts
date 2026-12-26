/** D-348 §8 slice 2 — `automation.arrival_offers.*`: path 1's offers (`arrival-offers.ts`), the paired owner's only,
 *  as rehearsal is (`automation-rehearsal-handler.ts`): arming saves a rehearsal in the owner's name, and the owner's
 *  review there is what switches it on. MCP-reserved (`MCP_RESERVED_RPC_PREFIXES`). */

import { RpcError, rehearsalObject, rehearsalText, type HandlerSlice, type ServerRpcRegistry } from '@recued/contracts';

import type { ExpectedFiles } from './expected-files.js';
import type { ArrivalOffers } from './arrival-offers.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import type { WsClient } from './ws-server.js';

export interface ArrivalOffersRpcDeps {
  readonly offers: ArrivalOffers | undefined;
  readonly expectedFiles?: ExpectedFiles;
  readonly clientTokens: Pick<ClientTokenStore, 'get'>;
}

type Methods = 'automation.arrival_offers.list' | 'automation.arrival_offers.never' | 'automation.arrival_offers.arm'
  | 'automation.arrival_offers.expected_files' | 'automation.arrival_offers.file_examples'
  | 'automation.arrival_offers.csv_columns' | 'automation.arrival_offers.accept_file'
  | 'automation.arrival_offers.expect_file' | 'automation.arrival_offers.stop_expecting_file';

const fields = (raw: unknown, keys: readonly string[]): Record<string, unknown> => {
  try {
    return rehearsalObject(raw ?? {}, keys);
  } catch {
    throw new RpcError('bad_request', 'Invalid offer fields.', 400);
  }
};

export const makeArrivalOffersHandlers = (
  deps: ArrivalOffersRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const paired = (client: WsClient) => {
    if (!deps) throw new RpcError('not_configured', 'Offers are unavailable on this server.', 503);
    const token = client.client_token_id ? deps.clientTokens.get(client.client_token_id) : null;
    const instance = client.token_instance_id ?? client.instance_id;
    if (!token || token.client_kind !== 'webclient' || client.client_kind !== 'webclient' || token.revoked_at !== null
      || !instance || token.metadata?.instance_id !== instance) {
      throw new RpcError('unauthorized', 'Open your offers in your paired webclient.', 403);
    }
    return { ...deps, actor: JSON.stringify([token.token_id, instance]) };
  };
  const owner = (client: WsClient) => {
    const { offers, actor } = paired(client);
    if (!offers) throw new RpcError('not_configured', 'Offers are unavailable on this server.', 503);
    return { offers, actor, check: () => { paired(client); } };
  };
  const files = (client: WsClient) => {
    const service = paired(client).expectedFiles;
    if (!service) throw new RpcError('not_configured', 'Expected files are unavailable on this server.', 503);
    service.assertUnlocked();
    return service;
  };
  return {
    methods: ['automation.arrival_offers.list', 'automation.arrival_offers.never', 'automation.arrival_offers.arm',
      'automation.arrival_offers.expected_files', 'automation.arrival_offers.file_examples',
      'automation.arrival_offers.csv_columns', 'automation.arrival_offers.accept_file',
      'automation.arrival_offers.expect_file', 'automation.arrival_offers.stop_expecting_file'],
    handlers: {
      'automation.arrival_offers.expected_files': async (raw, client) => {
        const service = files(client);
        fields(raw, []);
        return service.list();
      },
      'automation.arrival_offers.file_examples': async (raw, client) => {
        const service = files(client);
        const value = fields(raw, ['slug', 'before']);
        const slug = rehearsalText(value.slug, 'a file source', 256);
        if (value.before === undefined) return service.examples({ slug });
        const cursor = fields(value.before, ['received_at', 'record_id']);
        if (typeof cursor.received_at !== 'number' || !Number.isSafeInteger(cursor.received_at))
          throw new RpcError('bad_request', 'Invalid file cursor.', 400);
        return service.examples({ slug, before: { received_at: cursor.received_at,
          record_id: rehearsalText(cursor.record_id, 'a file', 8192) } });
      },
      'automation.arrival_offers.csv_columns': async (raw, client) => {
        const service = files(client);
        const input = fields(raw, ['slug', 'record_id', 'version']);
        return service.preview({ slug: rehearsalText(input.slug, 'a file source', 256),
          record_id: rehearsalText(input.record_id, 'a file', 8192), version: rehearsalText(input.version, 'a version', 100) },
        () => { files(client); });
      },
      'automation.arrival_offers.accept_file': async (raw, client) => {
        const service = files(client);
        const input = fields(raw, ['id', 'token']);
        return service.accept(rehearsalText(input.id, 'a check', 100), rehearsalText(input.token, 'a report', 100),
          () => { files(client); });
      },
      'automation.arrival_offers.expect_file': async (raw, client) => {
        const service = files(client);
        fields(raw, ['slug', 'record_id', 'version', 'frequency', 'day', 'time', 'time_zone', 'csv']);
        if (raw?.csv !== undefined) {
          const rule = fields(raw.csv, ['key', 'columns', 'date_column', 'hash']);
          if (!Array.isArray(rule.columns) || typeof rule.hash !== 'string') throw new RpcError('bad_request', 'Choose CSV columns.', 400);
        }
        return service.add({ ...raw, slug: rehearsalText(raw?.slug, 'a file source', 256),
          record_id: rehearsalText(raw?.record_id, 'a file', 8192) }, () => { files(client); });
      },
      'automation.arrival_offers.stop_expecting_file': async (raw, client) => {
        const service = files(client);
        return service.remove(rehearsalText(fields(raw, ['id']).id, 'an expected file', 100));
      },
      'automation.arrival_offers.list': async (raw, client) => {
        const { offers } = owner(client);
        fields(raw, []);
        return { offers: await offers.list() };
      },
      'automation.arrival_offers.never': async (raw, client) => {
        const { offers } = owner(client);
        const value = fields(raw, ['offer_id']);
        return offers.never(rehearsalText(value.offer_id, 'an offer id', 100));
      },
      'automation.arrival_offers.arm': async (raw, client) => {
        const { offers, actor, check } = owner(client);
        const value = fields(raw, ['offer_id', 'request_id']);
        const request_id = rehearsalText(value.request_id, 'a request id', 100);
        if (!/^[a-zA-Z0-9_-]+$/u.test(request_id)) throw new RpcError('bad_request', 'Invalid request id.', 400);
        return offers.arm(rehearsalText(value.offer_id, 'an offer id', 100), request_id, actor, check);
      },
    },
  };
};
