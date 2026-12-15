import { expect, test } from '@playwright/test';
import type { ChatPlanRecord, ChatSessionChange } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { ordinaryLocalChatFixture } from './harness/ordinary-local-receipts.js';

installFullAppHooks();

test('Chat finds the saved outcomes and opens their turns outside the transcript window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 590 });
  const now = Date.parse('2026-12-05T17:00Z');
  const minute = 60_000;
  const fixture = ordinaryLocalChatFixture(now - 120 * minute);
  const saved = fixture.messages[0]!;
  const intervening = Array.from({ length: 28 }, (_, index) => ({
    ...saved, id: 'stock-change-' + index, turn_id: 'stock-turn-' + index,
    content: 'Warehouse stock review ' + (index + 1), ts: saved.ts + (index + 1) * minute,
  }));
  const pending = { ...saved, id: 'pending-change', turn_id: 'pending-turn', content: 'Approve the stock edit when ready.', ts: saved.ts + 29 * minute };
  const unknown = { ...saved, id: 'uncertain-change', turn_id: 'uncertain-turn', content: 'The outcome of the booking edit needs a check.', ts: saved.ts + 30 * minute };
  const changes: ChatSessionChange[] = [
    { target: { kind: 'plan', id: 'plan-uncertain', message_id: unknown.id },
      kind: 'local_calendar', state: 'unconfirmed', label: 'Check booking', at: unknown.ts },
    { target: { kind: 'plan', id: 'plan-pending', message_id: pending.id },
      kind: 'records', state: 'awaiting_approval', label: 'Edit stock', at: pending.ts },
    ...intervening.slice().reverse().map((change): ChatSessionChange => ({
      target: { kind: 'call', id: 'call-' + change.id, message_id: change.id },
      kind: 'records', state: 'confirmed', label: change.content, at: change.ts, committed_at: change.ts,
    })),
    { target: { kind: 'plan', id: fixture.plans[0]!.plan.plan_id, message_id: saved.id },
      kind: 'local_calendar', state: 'confirmed', label: 'Reviewed meeting', at: saved.ts, committed_at: saved.ts + 20 },
  ];
  const originalPlan = fixture.plans[0]!.plan;
  const plans: ChatPlanRecord[] = [...fixture.plans,
    { plan: { ...originalPlan, plan_id: 'plan-pending', turn_id: pending.turn_id!, created_at: pending.ts,
      status: 'proposed', resolved_at: undefined, consumed_at: undefined }, message_id: pending.id, payload_available: true },
    { plan: { ...originalPlan, plan_id: 'plan-uncertain', turn_id: unknown.turn_id!, created_at: unknown.ts },
      message_id: unknown.id, payload_available: true, execution: { status: 'unknown', turn_id: 'uncertain-execution' } },
  ];
  const messages = [saved, ...intervening, pending, unknown, ...Array.from({ length: 130 }, (_, index) => ({
    ...saved, id: 'recent-' + index, turn_id: 'recent-turn-' + index, content: 'Later turn ' + index, ts: now + index,
  }))];
  await page.addInitScript(({ messages, plans, changes }) => {
    const session = { id: 'chat_1', title: 'Saved actions', created_at: messages[0]!.ts, last_active_at: messages.at(-1)!.ts,
      message_count: messages.length, archived: false, picker_state: { current: 'self' }, model_routing: { current: 'byok' } };
    const last = changes[29]!;
    const next = { at: last.at, id: `${last.target.kind}:${last.target.id}` };
    let failEarlier = true;
    Object.assign(window, { __connectionsFixture: (method: string, input?: {
      session_id?: string; before?: { at: number; id: string }; around_message_id?: string; limit?: number;
    }) => {
      if (method === 'chat.sessions.list') return { result: { sessions: [session] } };
      if (input?.session_id !== session.id) return undefined;
      if (method === 'chat.session.get') {
        const limit = input.limit ?? messages.length;
        const index = input.around_message_id ? messages.findIndex(message => message.id === input.around_message_id) : -1;
        const start = index < 0 ? Math.max(0, messages.length - limit) : Math.max(0, index - Math.floor(limit / 2));
        const rows = messages.slice(start, start + limit);
        const cursor = (message: typeof rows[number]) => ({ ts: message.ts, message_id: message.id });
        return { result: { ...session, messages: rows, plans, changes_available: true, has_more: start > 0,
          has_more_after: start + rows.length < messages.length,
          oldest_cursor: cursor(rows[0]!), newest_cursor: cursor(rows.at(-1)!) } };
      }
      if (method === 'chat.session.changes') {
        if (!input.before) return { result: { session_id: session.id, changes: changes.slice(0, 30), next } };
        if (input.before.at !== next.at || input.before.id !== next.id) {
          return { error: { code: 'bad_request', message: 'Expected the same cursor.' } };
        }
        if (failEarlier) {
          failEarlier = false;
          return { error: { code: 'unavailable', message: 'The earlier changes could not be loaded.' } };
        }
        return { result: { session_id: session.id, changes: changes.slice(30) } };
      }
      return undefined;
    } });
  }, { messages, plans, changes });
  await page.goto(`${HARNESS_URL}?chat=session&local_mutation_receipt=1#chat/session/chat_1`);
  const message = (id: string) => page.locator(`[data-recued-chat-route-message="${id}"]`);
  await expect(message('recent-129')).toBeVisible();
  for (const id of [saved.id, pending.id, unknown.id]) await expect(message(id)).toHaveCount(0);
  const composer = page.locator('[data-recued-chat-route-input]');
  await composer.fill('A draft to keep');
  const changesButton = page.getByRole('button', { name: 'Changes in this conversation' });
  const dialog = page.getByRole('dialog', { name: 'Changes in this conversation' });
  await changesButton.click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Check booking' })).toContainText('Outcome unconfirmed');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Edit stock' })).toContainText('Awaiting approval');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const earlier = dialog.getByRole('button', { name: 'Load earlier changes' });
  const retry = dialog.getByRole('button', { name: 'Retry', exact: true });
  const status = dialog.getByRole('status');
  await expect(dialog.getByRole('listitem')).toHaveCount(30);
  await expect(earlier).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await earlier.press('Enter');
  await expect(status).toHaveText('The earlier changes could not be loaded.');
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeFocused();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('listitem')).toHaveCount(30);
  await close.focus();
  await retry.click();
  const confirmed = dialog.getByRole('listitem').filter({ hasText: 'Reviewed meeting' });
  await expect(confirmed).toContainText('Confirmed');
  await expect(confirmed.getByRole('link')).toBeFocused();
  await expect(dialog.getByRole('listitem')).toHaveCount(31);
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.session.changes'))).toBe(3);
  await confirmed.getByRole('link').click();
  await expect(message(saved.id)).toBeFocused();
  await expect(page.locator('[data-plan-id="plan_local_confirmed"] [data-local-mutation-receipt]')).toContainText('Change confirmed');
  for (const [name, id] of [['Records · Edit stock', pending.id], ['Calendar · Check booking', unknown.id]]) {
    await changesButton.click();
    await dialog.getByRole('link', { name, exact: true }).click();
    await expect(message(id!)).toBeFocused();
  }
  await expect(page.locator('[data-plan-id="plan-uncertain"]')).toContainText('Somebody needs to check what happened');
  await changesButton.press('Enter');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(changesButton).toBeFocused();
  await expect(composer).toHaveValue('A draft to keep');
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.plan.approve') + window.__app.rpcCallCount('chat.send'))).toBe(0);
});

for (const width of [280, 1280]) {
  test(`Chat retains a confirmed local change through stale events and reload at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${HARNESS_URL}?chat=session&local_mutation_receipt=1#chat/session/chat_1`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const card = page.locator('[data-recued-chat-route-plan-card][data-plan-id="plan_local_confirmed"]');
    await expect(card.locator('[data-local-mutation-receipt]')).toContainText('Change confirmed');
    await expect(card).toContainText('Calendar saved this change');
    await expect(card).toContainText("The caller's result was not confirmed");
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'chat.tool_call_completed', session_id: 'chat_1', turn_id: 'execution_local', tool_name: 'calendar.update',
      plan_id: 'plan_local_confirmed', tier: 1, status: 'error', reason: 'execution_error', cursor: 100,
    } }));
    await expect(card.locator('[data-local-mutation-receipt]')).toContainText('Change confirmed');
    await expect(card.locator('[data-recued-chat-route-plan-retry]')).toHaveCount(0);
    await expect(card.locator('[data-recued-chat-route-plan-approve]')).toHaveCount(0);
    await expect(card.locator('[data-recued-chat-route-plan-continue]')).toHaveCount(0);
    await page.reload();
    await expect(card.locator('[data-local-mutation-receipt]')).toContainText('Change confirmed');
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.plan.approve'))).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test(`Chat receives a live confirmation despite a caller failure at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${HARNESS_URL}?chat=session&local_mutation_receipt=live#chat/session/chat_1`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const card = page.locator('[data-recued-chat-route-plan-card][data-plan-id="plan_local_confirmed"]');
    await expect(card).toContainText('Somebody needs to check what happened');
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'chat.tool_call_completed', session_id: 'chat_1', turn_id: 'execution_local', tool_name: 'calendar.update',
      plan_id: 'plan_local_confirmed', tier: 1, status: 'error', reason: 'execution_error', cursor: 100,
      plan_execution: { status: 'completed', turn_id: 'execution_local', result_ref: 'local-mutation:lmr_77777777-7777-4777-8777-777777777777',
        recovered_from: 'failed', local_receipt: { receipt_id: 'lmr_77777777-7777-4777-8777-777777777777',
          kind: 'local_calendar', committed_at: 1_700_000_000_000 } },
    } }));
    await expect(card.locator('[data-local-mutation-receipt]')).toContainText('Change confirmed');
    await expect(card).toContainText('The caller reported a failure after this change committed');
    await expect(card.locator('[data-recued-chat-route-plan-retry]')).toHaveCount(0);
    await expect(card.locator('[data-recued-chat-route-plan-approve]')).toHaveCount(0);
    await expect(card.locator('[data-recued-chat-route-plan-continue]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
