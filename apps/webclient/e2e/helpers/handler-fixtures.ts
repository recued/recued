import type { ChatOrchestrator } from '../../../../backend/server/src/chat-orchestrator.js';
import type { WsClient } from '../../../../backend/server/src/ws-server.js';

/** The in-process client a paired browser passes to RPC handlers. Tests of
 * token-based resolution can pass null for the unresolved instance. */
export const webclientCaller = (
  instance_id: string | null,
  token: Pick<WsClient, 'token_instance_id' | 'client_token_id'> = {},
): WsClient => ({
  ws: null, realm: 'e2e', client_kind: 'webclient', instance_id,
  display_name: 'Browser', connected_at: 0, ...token,
});

/** Read-only chat fixtures fail on a turn unless the test supplies it. */
export const chatHandlerOrchestrator = (
  runTurn: ChatOrchestrator['runTurn'] = async () => { throw new Error('Unexpected chat turn'); },
): ChatOrchestrator => ({
  runTurn,
  async runMessengerTurn() { throw new Error('Unexpected messenger turn'); },
  get sessionStore(): never { throw new Error('Unexpected chat session state access'); },
  get dispatch(): never { throw new Error('Unexpected chat dispatch'); },
});
