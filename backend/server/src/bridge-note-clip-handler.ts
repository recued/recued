import { randomBytes } from 'node:crypto';
import {
  RpcError,
  isBridgeNoteClipId,
  normalizeBridgeNoteClip,
  type BridgeNoteClip,
  type HandlerSlice,
  type ServerRpcRegistry,
} from '@recued/contracts';
import type { WsClient } from './ws-server.js';
import { resolveGatedClientInstanceId, resolveGatedClientOwnerId } from './ws-client-identity.js';

const CLIP_TTL_MS = 5 * 60 * 1_000;
const MAX_PENDING_CLIPS = 32;
type Methods = 'bridge.noteClip.stage' | 'bridge.noteClip.take';

const requirePairedOwner = (client: WsClient, kind: 'bridge' | 'webclient'): string => {
  const owner = resolveGatedClientOwnerId(client);
  if (client.client_kind !== kind || !client.client_token_id || !resolveGatedClientInstanceId(client) || !owner) {
    throw new RpcError('unauthorized', 'This action requires a paired Recued client.');
  }
  return owner;
};

/** One-use handoff. The server keeps the passage in memory until review opens or the clip expires. */
export const makeBridgeNoteClipHandlers = (): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const pending = new Map<string, {
    owner: string;
    clip: BridgeNoteClip;
    expiresAt: number;
    timer: ReturnType<typeof setTimeout>;
  }>();
  const remove = (id: string, entry: { timer: ReturnType<typeof setTimeout> }) => {
    clearTimeout(entry.timer);
    pending.delete(id);
  };

  return {
    methods: ['bridge.noteClip.stage', 'bridge.noteClip.take'],
    handlers: {
      'bridge.noteClip.stage': async (args, client) => {
        const owner = requirePairedOwner(client, 'bridge');
        const clip = normalizeBridgeNoteClip(args);
        if (!clip) throw new RpcError('invalid_argument', 'Select a passage on a web page and try again.');
        if (pending.size >= MAX_PENDING_CLIPS) {
          throw new RpcError('rpc_overloaded', 'There are too many clips waiting to be opened.');
        }
        const id = randomBytes(16).toString('hex');
        const timer = setTimeout(() => pending.delete(id), CLIP_TTL_MS);
        timer.unref();
        pending.set(id, { owner, clip, expiresAt: Date.now() + CLIP_TTL_MS, timer });
        return { id };
      },
      'bridge.noteClip.take': async (args, client) => {
        const owner = requirePairedOwner(client, 'webclient');
        if (!isBridgeNoteClipId(args?.id)) throw new RpcError('invalid_argument', 'Invalid clip link.');
        const entry = pending.get(args.id);
        if (!entry || entry.owner !== owner || entry.expiresAt <= Date.now()) {
          throw new RpcError('not_found', 'This clip is unavailable on the connected server.');
        }
        remove(args.id, entry);
        return { clip: entry.clip };
      },
    },
  };
};
