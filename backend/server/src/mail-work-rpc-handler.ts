import { RpcError, type HandlerSlice, type ServerRpcRegistry } from '@recued/contracts';
import type { WsClient } from './ws-server.js';
import type { MailWorkService } from './mail-work-service.js';

type Methods = 'mail.work.list' | 'mail.work.thread_chat' | 'mail.work.thread_chat_status' | 'mail.work.chat_threads' | 'mail.work.revise_draft' | 'mail.work.reply_prepare.set' | 'mail.work.get' | 'mail.work.create' | 'mail.work.update' | 'mail.work.review' | 'mail.work.search' | 'mail.work.delete';
export const makeMailWorkRpcHandlers = (service: MailWorkService | undefined): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (!service) return undefined;
  const owner = (client: WsClient, args: unknown): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', 'Following work requires a paired webclient.', 401);
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new RpcError('bad_request', 'Arguments are required.', 400);
  };
  return {
    methods: ['mail.work.list', 'mail.work.thread_chat', 'mail.work.thread_chat_status', 'mail.work.chat_threads', 'mail.work.revise_draft', 'mail.work.reply_prepare.set', 'mail.work.get', 'mail.work.create', 'mail.work.update', 'mail.work.review', 'mail.work.search', 'mail.work.delete'],
    handlers: {
      'mail.work.list': async (args, client) => { owner(client, args === undefined ? {} : args); return service.list(args); },
      'mail.work.thread_chat': async (args, client) => { owner(client, args); return service.threadChat(args); },
      'mail.work.thread_chat_status': async (args, client) => { owner(client, args); return service.threadChatStatus(args); },
      'mail.work.chat_threads': async (args, client) => { owner(client, args); return service.chatThreads(args); },
      'mail.work.revise_draft': async (args, client) => { owner(client, args); return service.reviseDraft(args); },
      // D-408 slice 8 — kept with the paired owner who turned it on: their revocation stops it.
      'mail.work.reply_prepare.set': async (args, client) => {
        owner(client, args);
        if (!client.client_token_id) throw new RpcError('unauthorized', 'Following work requires a paired webclient.', 401);
        return service.setReplyPrepare(args, client.client_token_id);
      },
      'mail.work.get': async (args, client) => { owner(client, args); return service.get(args.id); },
      'mail.work.create': async (args, client) => { owner(client, args); return service.create(args); },
      'mail.work.update': async (args, client) => { owner(client, args); return service.update(args); },
      'mail.work.review': async (args, client) => { owner(client, args); return service.review(args.id, args.expected_revision); },
      'mail.work.search': async (args, client) => { owner(client, args); return service.search(args.query); },
      'mail.work.delete': async (args, client) => { owner(client, args); return service.delete(args); },
    },
  };
};
