import { expect, test, type Locator } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { untilRead } from './helpers/second-click.js';

/** D-433 — the changes one reply asks for, on one card of the chat, each line with its own Yes and No. What is sent and said is
 *  the unit tests' (`d-137-p3-plan-approval-card.test.ts`); this has what only a browser shows: the lines and their buttons fit
 *  a phone and a desk, and the focus stays with the line that was answered. On a phone (§12), what the card gets of the screen:
 *  the head and the message box are one row each, the card is read from its top, and the view goes on once it is answered. */
const LINE = '[data-recued-chat-route-plan-group-item]';
const ANSWER = '[data-recued-chat-route-plan-line-answer]';
const TURN = 'turn_plan_continue_1'; // what the fixture's `chat.send` answers
const at = Date.parse('2027-01-07T12:00:00Z');
const PLANS = [
  { tool: 'calendar.update', args: { source_id: 'e1', status: 'cancelled' }, value_labels: { source_id: { e1: 'Lunch with Olga Serrano' } } },
  { tool: 'calendar.create', args: { summary: 'Visit from the doorbell man', start_at: at, end_at: at + 3_600_000 } },
  { tool: 'work.create', args: { kind: 'note', title: 'Doorbell man',
    body: 'Asked for 40 euros for the visit, cash or card. He brings the new button himself and needs the key of the cabinet in the hall.' } },
  { tool: 'work.update', args: { kind: 'asset', id: 'm1', ended_as: 'reached' },
    value_labels: { id: { m1: 'Run 14 km without stopping' }, kind: { asset: 'Milestone' }, ended_as: { reached: 'Reached' } } },
];

installFullAppHooks();

// An iPhone as Safari leaves it: 844 px less its own bars.
for (const [name, device] of [['a phone', { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true }],
  ['a desk', { viewport: { width: 1280, height: 900 } }]] as const) test.describe(name, () => {
  test.use(device);
  test('each line of a reply\'s card is answered where it stands', async ({ page }) => {
    const { width } = device.viewport;
    const phone = name === 'a phone';
    await page.goto(`${HARNESS_URL}?chat=session#chat/session/chat_1`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate((turn) => {
      const w = window as unknown as { __sent: unknown[] };
      w.__sent = [];
      Object.assign(window, { __connectionsFixture: async (method: string, args: { plan_id: string }) => {
        if (method !== 'chat.plan.approve' && method !== 'chat.plan.cancel') return undefined;
        w.__sent.push([method, args]);
        return { result: { plan: { plan_id: args.plan_id, session_id: 'chat_1', turn_id: turn, tool: 'work.create', tier: 1, classification: 'write',
          args: {}, args_hash: args.plan_id, status: method === 'chat.plan.approve' ? 'approved' : 'cancelled', created_at: 1, resolved_at: 3,
          hold: { run_id: `run-${args.plan_id}`, card: 'card:reply' } } } };
      } });
    }, TURN);

    const messages = page.locator('[data-recued-chat-route-messages]');
    const box = page.locator('[data-recued-chat-route-composer]');
    const input = page.locator('[data-recued-chat-route-input]');
    const tall = (of: Locator) => of.evaluate((el) => el.getBoundingClientRect().height);
    const fromTheEnd = () => messages.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
    if (phone) {
      // The message sent, the keyboard goes and the box is one line, as the head is.
      await input.tap();
      await input.fill('Put these in for me');
      await page.locator('[data-recued-chat-route-send]').tap();
      await expect(input).toHaveValue('');
      await expect(input).not.toBeFocused();
      await expect.poll(() => tall(box)).toBeLessThan(70);
      expect(await tall(page.locator('.chat-thread-header'))).toBeLessThan(60);
    }
    const fire = (event: Record<string, unknown>) => page.evaluate((event) => window.__app.fireMessage({ type: 'server_event', event }), event);
    for (const [i, plan] of PLANS.entries()) {
      await fire({ kind: 'chat.plan_proposed', session_id: 'chat_1', turn_id: TURN, plan_id: `p${String(i)}`, tier: 1, args_hash: `p${String(i)}`,
        created_at: 1, held: true, card: 'card:reply', cursor: i + 1, ...plan });
    }
    await fire({ kind: 'chat.message_complete', session_id: 'chat_1', turn_id: TURN, cursor: 10,
      final: { id: 'answer', session_id: 'chat_1', turn_id: TURN, role: 'assistant', contributor: 'model',
        content: 'I asked you for all of them.', target_server: 'self', ts: 2,
        picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 'fixture' } },
        model_used: { provider: 'local', model_id: 'fixture' } } });
    const card = page.locator('[data-recued-chat-route-plan-group]');
    await expect(card.locator(LINE)).toHaveCount(4);

    // Every line's text and buttons stand inside the card, beside each other, big enough for a finger on a phone.
    const inside = await card.evaluate((el, [line, answer]) => {
      const box = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll(line!)).map((row) => {
        const text = row.querySelector('.chat-plan-group-body')!.getBoundingClientRect();
        const [yes, no] = Array.from(row.querySelectorAll(answer!)).map((button) => button.getBoundingClientRect());
        return { apart: text.right <= yes!.left && yes!.right <= no!.left, inCard: no!.right <= box.right && text.left >= box.left,
          room: text.width, tall: Math.min(yes!.height, no!.height) };
      });
    }, [LINE, ANSWER]);
    for (const row of inside) {
      expect(row).toMatchObject({ apart: true, inCard: true });
      expect(row.room).toBeGreaterThan(150);
      expect(row.tall).toBeGreaterThanOrEqual(width < 520 ? 44 : 36);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (phone) {
      // It is read from its first line; the answer to them all is further down.
      const seen = await card.evaluate((el, [line, scroller]) => {
        const view = el.closest(scroller!)!.getBoundingClientRect();
        return { from: el.closest('[data-recued-chat-route-plan-card]')!.getBoundingClientRect().top - view.top,
          whole: Array.from(el.querySelectorAll(line!)).filter((row) => row.getBoundingClientRect().bottom <= view.bottom).length };
      }, [LINE, '[data-recued-chat-route-messages]']);
      expect(Math.abs(seen.from)).toBeLessThanOrEqual(1);
      expect(seen.whole).toBeGreaterThanOrEqual(2);
      if (process.env.CARD_LOOK !== undefined) await page.screenshot({ path: `${process.env.CARD_LOOK}/phone-arrived.png` });
    }

    // Answered with the keyboard: the focus stays on that line, and the next one is not answered by it.
    await untilRead(page);
    const second = card.locator(LINE).nth(1);
    await second.locator(ANSWER).nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(second).toContainText('(you said no)');
    await expect(second).toBeFocused();
    await expect(card.getByRole('button', { name: 'Say yes to the other 3' })).toBeVisible();
    await page.keyboard.press('Enter');
    await untilRead(page);
    await card.getByRole('button', { name: 'Say yes to the other 3' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: unknown[] }).__sent)).toEqual([
      ['chat.plan.cancel', { plan_id: 'p1' }], ['chat.plan.approve', { plan_id: 'p0', card_plan_ids: ['p0', 'p2', 'p3'] }]]);
    // Answered, the view is at the end again, where the conversation goes on.
    await expect.poll(fromTheEnd).toBeLessThanOrEqual(1);
    if (phone) {
      await input.tap();
      await expect(input).toBeFocused();
      expect(await tall(box)).toBeGreaterThan(150);
      expect(await fromTheEnd()).toBeLessThanOrEqual(1);
    }
    if (process.env.CARD_LOOK !== undefined) await card.screenshot({ path: `${process.env.CARD_LOOK}/${String(width)}-after.png` });
  });
});
