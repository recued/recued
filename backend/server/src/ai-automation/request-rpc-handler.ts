import { RpcError, type HandlerSlice, type ServerRpcRegistry } from '@recued/contracts';
import type { WsClient } from '../ws-server.js';
import type { AutomationRequests } from './automation-requests.js';
import { fields, readCheck, readRef } from './resolve-request.js';

type Methods = Extract<keyof ServerRpcRegistry, `ai_automation.request.${string}`>;

/** Only a paired UI can answer a proposal. A model, Bridge or inbound channel
 * never receives an adapter to the decisions below. */
export const makeAutomationRequestHandlers = (service: AutomationRequests | undefined):
  HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (!service) return undefined;
  return {
    methods: ['ai_automation.request.check', 'ai_automation.request.preview', 'ai_automation.request.refine', 'ai_automation.request.rehearse', 'ai_automation.request.activate',
      'ai_automation.request.discard', 'ai_automation.request.control', 'ai_automation.request.status', 'ai_automation.request.reply',
      'ai_automation.request.suggestions', 'ai_automation.request.history', 'ai_automation.request.monitor', 'ai_automation.request.growth', 'ai_automation.request.github'],
    handlers: {
      'ai_automation.request.github': async (raw, client) => {
        service.owner(client);
        if (!service.github) throw new RpcError('forbidden','GitHub Conversations is unavailable.',403);
        return service.github.command(raw);
      },
      'ai_automation.request.growth': async (raw, client) => {
        if (!service.growth) throw new RpcError('forbidden', 'Marketing & Audience Growth is unavailable.', 403);
        return service.growth.command(raw,()=>service.owner(client),client);
      },
      'ai_automation.request.monitor': async (raw, client) => {
        service.owner(client);
        return raw?.action==='send_once' ? service.sendOnce(raw,client) : service.monitor(raw);
      },
      'ai_automation.request.reply': (raw, client) => service.reply(raw, client),
      'ai_automation.request.suggestions': async (raw, client) => {
        service.owner(client);
        service.preferences(raw);
      },
      'ai_automation.request.history': async (raw, client) => {
        service.owner(client);
        return service.history(readRef(raw));
      },
      'ai_automation.request.check': async (raw, client) => {
        service.owner(client);
        return service.check(readCheck(raw));
      },
      'ai_automation.request.rehearse': (raw,client) => service.rehearse(raw,client),
      'ai_automation.request.refine': async (raw, client) => {
        service.owner(client);
        return service.refine(raw);
      },
      'ai_automation.request.preview': async (raw, client) => {
        service.owner(client);
        return service.preview(raw);
      },
      'ai_automation.request.activate': async (raw, client) => {
        service.owner(client);
        return service.activate(readRef(raw));
      },
      'ai_automation.request.discard': async (raw, client) => {
        service.owner(client);
        return service.discard(readRef(raw));
      },
      'ai_automation.request.control': async (raw, client) => {
        service.owner(client);
        const { id, revision, action } = fields(raw, ['id', 'revision', 'action']);
        if (action !== 'pause' && action !== 'resume' && action !== 'stop' && action !== 'acknowledge')
          throw new RpcError('bad_request', 'Choose how to change this task check.', 400);
        return service.control({ ...readRef({ id, revision }), action });
      },
      'ai_automation.request.status': async (_raw, client) => {
        service.owner(client);
        return service.status();
      },
    },
  };
};
