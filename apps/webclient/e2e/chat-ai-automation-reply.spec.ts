import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { untilRead } from './helpers/second-click.js';

/** D-410 slice 4a, part 2 — an AI automation's held reply, changed on its card in the case's Chat (§1.1, §15.5). The
 *  ask's "Change it in Chat" lands on the card; the owner rewrites the reply in its field, stays in it through a
 *  redraw, and the yes sends it as shown. The route tests cover what is sent; this covers what only a browser does:
 *  the field drawn from markup, focus, and a landing that must not take the owner out of the field. */
const CARD = '[data-recued-chat-route-plan-card][data-plan-id="held-reply"]';
const FIELD = `${CARD} [data-chat-plan-reply-field]`;
const APPROVE = `${CARD} [data-recued-chat-route-plan-approve]`;
const BODY = 'Hello Dana,\n\nOrder #4821 left our warehouse on Monday, so it should reach you by Friday.\n\nBest,\nSam';
const ARGS = { body: BODY, to: 'dana@example.com', answers: { slug: 'support', record_id: 'mail-1' } };
const HASH = 'h'.repeat(64);

installFullAppHooks();

test('a held reply is rewritten on its card, kept through a redraw, and sent as shown', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?chat=session#chat/session/chat_1/plan/held-reply`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate((hash) => {
    const w = window as unknown as { __approved: unknown[] };
    w.__approved = [];
    Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
      if (method !== 'chat.plan.approve') return undefined;
      w.__approved.push(args);
      const body = (args as { edited_args?: { body?: string } }).edited_args?.body;
      // As the server does: an edited plan is stored with its new arguments, under their new hash.
      return { result: { plan: {
        plan_id: 'held-reply', session_id: 'chat_1', turn_id: 'reply-turn', tool: 'case.reply', tier: 1,
        classification: 'write', args: { to: 'dana@example.com', body }, args_hash: body === undefined ? hash : 'e'.repeat(64),
        status: 'approved', created_at: 1, resolved_at: 3, hold: { run_id: 'run-1' },
      } } };
    } });
  }, HASH);
  const fire = (event: Record<string, unknown>) => page.evaluate((event) =>
    window.__app.fireMessage({ type: 'server_event', event }), event);
  await fire({ kind: 'chat.plan_proposed', session_id: 'chat_1', turn_id: 'reply-turn', plan_id: 'held-reply',
    tool: 'case.reply', tier: 1, args: ARGS, args_hash: HASH, created_at: 1, held: true, editable_args: ['body'], cursor: 1 });
  await fire({ kind: 'chat.message_complete', session_id: 'chat_1', turn_id: 'reply-turn', cursor: 2,
    final: { id: 'reply-answer', session_id: 'chat_1', turn_id: 'reply-turn', role: 'assistant', contributor: 'model',
      content: 'Waiting for your approval: Reply to an email.', target_server: 'self', ts: 2,
      picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 'fixture' } },
      model_used: { provider: 'local', model_id: 'fixture' } } });

  // Landed on, with the reply whole in its field, and neither the text nor the email it answers among the details.
  const card = page.locator(CARD);
  await expect(card).toHaveAttribute('data-recued-chat-route-plan-target', '');
  await expect(page.locator(FIELD)).toHaveValue(BODY);
  await expect(card).toContainText('Saying yes sends it as shown here.');
  await expect(card.locator('.chat-plan-card-details')).not.toContainText('mail-1');

  // Rewritten in place, at length; a redraw (another call arriving) keeps the owner in the field, the text, the caret,
  // and where they had scrolled to in it.
  const long = Array.from({ length: 30 }, (_, i) => `Paragraph ${String(i + 1)} of a long reply to Dana.`).join('\n\n');
  await page.locator(FIELD).fill(long);
  const before = await page.locator(FIELD).evaluate((el: HTMLTextAreaElement) => {
    el.setSelectionRange(600, 610);
    el.scrollTop = 400;
    return { scroll: el.scrollTop, room: el.scrollHeight - el.clientHeight };
  });
  expect(before.room, 'the reply scrolls in its field').toBeGreaterThan(400);
  await fire({ kind: 'chat.plan_proposed', session_id: 'chat_1', turn_id: 'other-turn', plan_id: 'other-call',
    tool: 'mail.send', tier: 2, args: { to: 'ops@example.com', body: 'Note' }, args_hash: 'o'.repeat(64), created_at: 3, cursor: 3 });
  await expect(page.locator('[data-recued-chat-route-plan-card][data-plan-id="other-call"]')).toBeVisible();
  await expect(page.locator(FIELD)).toBeFocused();
  await expect(page.locator(FIELD)).toHaveValue(long);
  const after = await page.locator(FIELD).evaluate((el: HTMLTextAreaElement) => ({
    selection: [el.selectionStart, el.selectionEnd], scroll: el.scrollTop,
  }));
  expect(after.selection).toEqual([600, 610]);
  expect(Math.abs(after.scroll - before.scroll)).toBeLessThanOrEqual(2);

  // Cleared, it is not sent: the card asks for words, and still waits.
  await page.locator(FIELD).fill('   ');
  await page.locator(APPROVE).click();
  await expect(card.locator('[role="alert"]')).toHaveText('Write the reply, or say no to sending it.');
  await expect(card).toHaveAttribute('data-status', 'proposed');
  expect(await page.evaluate(() => (window as unknown as { __approved: unknown[] }).__approved)).toEqual([]);

  // Rewritten again, the yes carries it as shown, trimmed, and the card settles.
  await page.locator(FIELD).fill('  Hello Dana,\n\nIt reaches you Friday.\n');
  await untilRead(page);
  await page.locator(APPROVE).click();
  await expect(card).toHaveAttribute('data-status', 'approved');
  await expect(page.locator(FIELD)).toHaveCount(0);
  // The card shows the reply that was sent, not the one the automation wrote.
  await expect(card.locator('.chat-plan-card-details')).toContainText('It reaches you Friday.');
  await expect(card.locator('.chat-plan-card-details')).not.toContainText('left our warehouse');
  expect(await page.evaluate(() => (window as unknown as { __approved: unknown[] }).__approved)).toEqual([
    { plan_id: 'held-reply', edited_args: { body: 'Hello Dana,\n\nIt reaches you Friday.' } },
  ]);
});
