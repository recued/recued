import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { ChatSessionBranchRequest } from '@recued/contracts';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import type { ChatOrchestrator } from '../../../backend/server/src/chat-orchestrator.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { CHAT_INPUT, CHAT_MESSAGE, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('branches from an earlier answer and opens the same chat after a lost reply', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'chat-branch-browser' };
    ensureChatSchema(db);
    const store = createChatStore(db, () => Buffer.alloc(32, 42));
    store.createSession({ id: 'original', title: 'Release plan' });
    const append = (id: string, role: 'user' | 'assistant', content: string, ts: number) => store.appendMessage({
      id, session_id: 'original', role, content, ts, target_server: 'self',
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' },
    });
    await append('question', 'user', 'Plan the first rollout', 1);
    await append('selected', 'assistant', 'Start with a small group.', 2);
    await append('later', 'assistant', 'Later answer about the full release.', 3);
    const { handlers } = makeChatHandlers({ store, selfSignature: signature, orchestrator: {} as ChatOrchestrator })!;
    const client = { instance_id: 'paired-browser', client_kind: 'webclient' } as WsClient;
    const requests: ChatSessionBranchRequest[] = [];
    await page.exposeFunction('__chatBranchRpc', async (method: string, args: never) => {
      const handler = handlers[method as keyof typeof handlers];
      if (!handler || !['chat.session.get', 'chat.session.branch', 'chat.sessions.list'].includes(method)) return undefined;
      try {
        const result = await handler(args, client);
        if (method === 'chat.session.branch') {
          requests.push(args);
          if (requests.length === 1) return { error: { code: 'connection_lost', message: 'Branch acknowledgement was lost.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'unavailable',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __chatBranchRpc(method: string, args: unknown): Promise<unknown> }).__chatBranchRpc(method, args),
    }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HARNESS_URL}?chat-branch=1#chat/session/original`);
    const selected = page.locator(`[${CHAT_MESSAGE}="selected"]`);
    const action = selected.getByRole('button', { name: 'Branch from this answer' });
    const drafts = page.locator(`[${CHAT_INPUT}]`);
    await expect(action).toBeVisible();
    await drafts.fill('An unsent note for the original chat');
    await action.focus();
    await action.press('Enter');
    await expect(selected.getByRole('alert')).toContainText('The connection dropped');
    await expect(action).toBeFocused();
    expect(store.listSessions()).toHaveLength(2);
    await action.press('Enter');

    const branch = store.listSessions().find(session => session.id !== 'original')!.id;
    const heading = page.getByRole('heading', { name: 'Branch of Release plan' });
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`#chat/session/${branch}$`));
    await expect(page.getByText('Plan the first rollout', { exact: true })).toBeVisible();
    await expect(page.getByText('Start with a small group.', { exact: true })).toBeVisible();
    await expect(page.getByText('Later answer about the full release.', { exact: true })).toHaveCount(0);
    await expect(drafts).toHaveValue('');
    await expect(page.getByRole('link', { name: 'Original answer' })).toHaveAttribute('href', '#chat/session/original/answer/selected');
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[0]).toMatchObject({ session_id: 'original', message_id: 'selected' });
    expect(store.listSessions()).toHaveLength(2);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);

    await page.goBack();
    await expect(page).toHaveURL(/#chat\/session\/original\/answer\/selected$/);
    await expect(selected).toBeFocused();
    await expect(drafts).toHaveValue('An unsent note for the original chat');
    await drafts.fill('');
    await page.goForward();
    await expect(heading).toBeVisible();
    await page.reload();
    await expect(heading).toBeVisible();
    await page.getByRole('link', { name: 'Original answer' }).click();
    await expect(selected).toBeFocused();
  } finally {
    db.close();
  }
});
