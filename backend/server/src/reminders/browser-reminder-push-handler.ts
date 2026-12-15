import { RpcError, type HandlerSlice, type ServerRpcRegistry } from '@recued/contracts';
import type { WsClient } from '../ws-server.js';
import type { BrowserReminderPush } from './browser-reminder-push.js';
import type { BrowserApprovalPush } from './browser-approval-push.js';

type Method = 'notifications.browser_reminders.status' | 'notifications.browser_reminders.key'
  | 'notifications.browser_reminders.enable' | 'notifications.browser_reminders.disable';

const pairedBrowser = (client: WsClient): string => {
  if (client.client_kind !== 'webclient' || !client.client_token_id || !client.token_instance_id) {
    throw new RpcError('unauthorized', 'A paired browser is required.', 401);
  }
  return client.token_instance_id;
};

export function makeBrowserReminderHandlers(push?: BrowserReminderPush): HandlerSlice<ServerRpcRegistry, Method, WsClient> | undefined {
  if (!push) return;
  return {
    methods: ['notifications.browser_reminders.status', 'notifications.browser_reminders.key',
      'notifications.browser_reminders.enable', 'notifications.browser_reminders.disable'],
    handlers: {
      'notifications.browser_reminders.status': async (_, client) => push.status(pairedBrowser(client)),
      'notifications.browser_reminders.key': async (_, client) => push.key(pairedBrowser(client)),
      'notifications.browser_reminders.enable': async (input, client) => push.enable(pairedBrowser(client), input),
      'notifications.browser_reminders.disable': async (_, client) => push.disable(pairedBrowser(client)),
    },
  };
}

type ApprovalMethod = 'notifications.browser_approvals.status' | 'notifications.browser_approvals.key'
  | 'notifications.browser_approvals.enable' | 'notifications.browser_approvals.disable';

export function makeBrowserApprovalHandlers(push?: BrowserApprovalPush): HandlerSlice<ServerRpcRegistry, ApprovalMethod, WsClient> | undefined {
  if (!push) return;
  return {
    methods: ['notifications.browser_approvals.status', 'notifications.browser_approvals.key',
      'notifications.browser_approvals.enable', 'notifications.browser_approvals.disable'],
    handlers: {
      'notifications.browser_approvals.status': async (_, client) => push.status(pairedBrowser(client)),
      'notifications.browser_approvals.key': async (_, client) => push.key(pairedBrowser(client)),
      'notifications.browser_approvals.enable': async (input, client) => push.enable(pairedBrowser(client), input),
      'notifications.browser_approvals.disable': async (_, client) => push.disable(pairedBrowser(client)),
    },
  };
}
