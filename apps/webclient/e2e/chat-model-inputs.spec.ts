import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import { chatHandlerOrchestrator, webclientCaller } from './helpers/handler-fixtures.js';
import { CHAT_MESSAGE, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('reads only the chosen model input and keeps the capture out of other answers', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureChatSchema(db);
    const store = createChatStore(db, () => Buffer.alloc(32, 13));
    const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'model-input-fixture' };
    store.createSession({ id: 'saved-chat', title: 'Customer question' });
    const answer = { session_id: 'saved-chat', role: 'assistant' as const, target_server: 'self' as const,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'free_pool', model_id: 'turn-label' } };
    await store.appendMessage({ ...answer, id: 'with-inputs', content: 'I checked the customer record.', ts: 10 });
    await store.appendMessage({ ...answer, id: 'without-inputs', content: 'This answer has no captured inputs.', ts: 20 });
    const capture = JSON.stringify({
      'llm.prompt': JSON.stringify({ user_message: 'Check pii.Person2', chat_tail: [{ content: 'Earlier message' }],
        prior_tool_calls: [{ result: '<em>Customer record</em> for pii.Person2. '
          + 'Saved order history. '.repeat(3400) + 'End of record.' }] }),
    });
    await store.appendEgress('saved-chat', 'with-inputs', [
      { call_index: 1, provider: 'Fixture AI', model_id: 'check-model', ts: 2, prompt: capture },
      { call_index: 0, model_id: 'turn-label', ts: 1, prompt: 'An older captured input' },
    ]);
    const { handlers } = makeChatHandlers({ store, selfSignature: signature, orchestrator: chatHandlerOrchestrator() })!;
    const owner = webclientCaller(null, { client_token_id: 'paired-token', token_instance_id: 'paired-browser' });
    await page.exposeFunction('__chatModelInputsRpc', async (method: string, args: never) => {
      if (!['chat.sessions.list', 'chat.session.get', 'chat.egress.list', 'chat.egress.get'].includes(method)) return undefined;
      const result = await handlers[method as keyof typeof handlers](args, owner);
      return { result };
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __chatModelInputsRpc(method: string, args: unknown): Promise<unknown> }).__chatModelInputsRpc(method, args),
    }));
    await page.setViewportSize({ width: 390, height: 500 });
    await page.goto(`${HARNESS_URL}?model-inputs=1#chat/session/saved-chat`);
    const action = page.locator(`[${CHAT_MESSAGE}="with-inputs"]`).getByRole('button', { name: 'Model inputs' });
    await expect(action).toBeVisible();
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.egress.list'))).toBe(0);
    await action.focus();
    await action.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Model inputs' });
    await expect(dialog.locator('summary')).toHaveText([
      'Call 1 · Model unverified', 'Call 2 · Fixture AI · check-model',
    ]);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.egress.get'))).toBe(0);
    await dialog.getByText('Call 2 · Fixture AI · check-model', { exact: true }).click();
    await expect(dialog.getByText('1 earlier message · 1 tool entry', { exact: true })).toBeVisible();
    const visibleInput = dialog.locator('pre').filter({ visible: true });
    await expect(visibleInput).toContainText('<em>Customer record</em> for pii.Person2');
    await expect(dialog.locator('pre em')).toHaveCount(0);
    await expect(dialog.getByText('An older captured input', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.egress.get'))).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
    const firstPart = await visibleInput.textContent();
    await dialog.getByRole('button', { name: 'Next part' }).click();
    await expect(visibleInput).toContainText('End of record.');
    expect(firstPart! + await visibleInput.textContent()).toBe(capture);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(action).toBeFocused();

    await page.locator(`[${CHAT_MESSAGE}="without-inputs"]`).getByRole('button', { name: 'Model inputs' }).click();
    await expect(dialog).toContainText('No model inputs were captured for this answer.');
    await expect(dialog.locator('pre')).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  } finally {
    db.close();
  }
});
