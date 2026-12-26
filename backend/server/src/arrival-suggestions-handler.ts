/** D-348 §8.8 slices 4c, 4d — `automation.arrival_suggestions.*`: path 2's suggestions (`arrival-suggestions.ts`), the
 *  paired owner's only, as path 1's offers are (`arrival-offers-handler.ts`): an answer here approves or refuses a held
 *  change in the owner's name, and Make it an automation saves a recipe and a rehearsal in it. MCP-reserved
 *  (`MCP_RESERVED_RPC_PREFIXES`): an AI that could reach it would approve its own suggestion. */

import {
  ARRIVAL_SUGGESTION_ANSWERS,
  RpcError,
  rehearsalObject,
  rehearsalText,
  type ArrivalSuggestionAnswer,
  type HandlerSlice,
  type ServerRpcRegistry,
} from '@recued/contracts';

import type { ArrivalSuggestions } from './arrival-suggestions.js';
import type { ClientTokenStore } from './pairing/client-tokens.js';
import type { WsClient } from './ws-server.js';

export interface ArrivalSuggestionsRpcDeps {
  readonly suggestions: ArrivalSuggestions;
  readonly clientTokens: Pick<ClientTokenStore, 'get'>;
}

type Methods = 'automation.arrival_suggestions.list' | 'automation.arrival_suggestions.answer'
  | 'automation.arrival_suggestions.automate';

/** The longest text the owner may put in place of what the AI wrote. */
const WRITTEN_CHARS = 10_000;

const fields = (raw: unknown, keys: readonly string[]): Record<string, unknown> => {
  try {
    return rehearsalObject(raw ?? {}, keys);
  } catch {
    throw new RpcError('bad_request', 'Invalid suggestion fields.', 400);
  }
};

const emailOf = (raw: unknown): { slug: string; record_id: string } => {
  const value = fields(raw, ['slug', 'record_id']);
  return { slug: rehearsalText(value.slug, 'a mailbox', 200), record_id: rehearsalText(value.record_id, 'an email', 500) };
};

const writtenOf = (raw: unknown): Record<string, string> | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RpcError('bad_request', 'Invalid suggestion fields.', 400);
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 20) throw new RpcError('bad_request', 'Invalid suggestion fields.', 400);
  return Object.fromEntries(entries.map(([key, text]) => {
    if (!/^[a-zA-Z0-9_]{1,100}$/u.test(key) || typeof text !== 'string' || text.length > WRITTEN_CHARS) {
      throw new RpcError('bad_request', 'Invalid suggestion fields.', 400);
    }
    return [key, text];
  }));
};

export const makeArrivalSuggestionsHandlers = (
  deps: ArrivalSuggestionsRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const owner = (client: WsClient): ArrivalSuggestions => ownerOf(client).suggestions;
  /** The owner, and who acts: the rehearsal saved with an automation is saved in the owner's name, as the offers' is. */
  const ownerOf = (client: WsClient): { suggestions: ArrivalSuggestions; actor: string; check: () => void } => {
    if (!deps) throw new RpcError('not_configured', 'Suggestions are unavailable on this server.', 503);
    const token = client.client_token_id ? deps.clientTokens.get(client.client_token_id) : null;
    const instance = client.token_instance_id ?? client.instance_id;
    if (!token || token.client_kind !== 'webclient' || client.client_kind !== 'webclient' || token.revoked_at !== null
      || !instance || token.metadata?.instance_id !== instance) {
      throw new RpcError('unauthorized', 'Open your suggestions in your paired webclient.', 403);
    }
    return { suggestions: deps.suggestions, actor: JSON.stringify([token.token_id, instance]), check: () => { ownerOf(client); } };
  };
  return {
    methods: ['automation.arrival_suggestions.list', 'automation.arrival_suggestions.answer',
      'automation.arrival_suggestions.automate'],
    handlers: {
      'automation.arrival_suggestions.list': async (raw, client) => {
        const suggestions = owner(client);
        const value = fields(raw, ['email']);
        return { suggestions: await suggestions.list(value.email === undefined ? {} : { email: emailOf(value.email) }) };
      },
      'automation.arrival_suggestions.answer': async (raw, client) => {
        const suggestions = owner(client);
        const value = fields(raw, ['suggestion_id', 'answer', 'written']);
        const answer = value.answer;
        if (typeof answer !== 'string' || !(ARRIVAL_SUGGESTION_ANSWERS as readonly string[]).includes(answer)) {
          throw new RpcError('bad_request', 'Invalid answer.', 400);
        }
        const written = writtenOf(value.written);
        if (written !== undefined && answer !== 'do_it') throw new RpcError('bad_request', 'Only Do it takes a change.', 400);
        return suggestions.answer(rehearsalText(value.suggestion_id, 'a suggestion id', 100),
          answer as ArrivalSuggestionAnswer, written);
      },
      'automation.arrival_suggestions.automate': async (raw, client) => {
        const { suggestions, actor, check } = ownerOf(client);
        const value = fields(raw, ['suggestion_id', 'request_id']);
        const request_id = rehearsalText(value.request_id, 'a request id', 100);
        if (!/^[a-zA-Z0-9_-]+$/u.test(request_id)) throw new RpcError('bad_request', 'Invalid request id.', 400);
        return suggestions.automate(rehearsalText(value.suggestion_id, 'a suggestion id', 100), request_id, actor, check);
      },
    },
  };
};
