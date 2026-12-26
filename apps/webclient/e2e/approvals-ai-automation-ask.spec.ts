import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL } from './helpers/full-app.js';

/** D-410 slice 4a, part 2 — an AI automation's asks in Approvals and the tray (§7, §15.5, ruling 15). The card says
 *  what the call does with the reply whole and why it asks, and Take over withdraws every ask in the case. The route
 *  and tray tests cover what is called and said; this covers what only a browser does: the reply's line breaks drawn,
 *  a narrow page that does not scroll sideways, Take over as a screen reader hears it, held through a repaint, and
 *  where focus goes when the case's cards leave. The asks are the server's, as the composed server writes them. */
const REPLY = 'Hello Ana,\n\nWe open 9 to 1 on Saturdays.\n\nSee you then!';
/** How its grid came to it, marked as such by the server: under "The technical bits" (2026-12-24). */
const WORKINGS = [
  { label: 'Case', value: 'Routine', detail: true },
  { label: 'Action', value: 'Reply, rank 4 of 5', detail: true },
  { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true },
];
const REASONS = [
  { label: 'Why', value: 'its settings ask you until you have approved this a few times' },
  { label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' },
];
const WHY = [...WORKINGS, ...REASONS];
const NAME = 'Approve: Reply to an email';
const ASKS = [
  {
    ask_id: 'ask-reply', title: NAME, created_at: 1_699_999_990_000,
    text: [
      'Your AI automation wants to reply to an email.',
      'Write actions change data outside Recued, so Recued held it for you.',
      'Technical: tool case.reply.',
      '',
      '- Reply: Hello Ana, We open 9 to 1 on Saturdays. See you then!',
      '- To: ana@shop.example',
      '- Thread: “Quick question”',
      '',
      ...REASONS.map((row) => `- ${row.label}: ${row.value}`),
      '',
      'To change it first, open the chat “Quick question” in Recued.',
      '',
      'Approve?',
    ].join('\n'),
    options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
    details: [
      { label: 'Reply', value: REPLY, ai_written: true },
      { label: 'To', value: 'ana@shop.example' },
      { label: 'Thread', value: '“Quick question”' },
    ],
    chat_plan: { session_id: 'chat_1', plan_id: 'plan-reply', changeable: true },
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: WHY },
  },
  {
    ask_id: 'ask-task', title: 'Approve: Add a task', created_at: 1_699_999_991_000,
    text: 'Your AI automation wants to add a task.\nWrite actions change your data in Recued, so Recued held it for you.'
      + '\nTechnical: tool work.create.\n\n  title: Call Ana back about Saturday\n\n- Why: its settings ask you until you have approved this a few times\n\nApprove?',
    options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: [REASONS[0]] },
  },
  {
    ask_id: 'ask-other', title: 'Send the customer follow-up?', created_at: 1_699_999_992_000,
    text: 'This will send one email to customer@example.com.',
    options: [{ id: 'approve', label: 'Approve' }, { id: 'reject', label: 'Reject' }],
  },
];

/** The server's answers, set before the app starts: the asks, and Take over, which withdraws the case's asks. `hold`
 *  keeps Take over waiting until the test lets it go. */
const install = (page: Page, hold = false, asks: readonly unknown[] = ASKS) => page.addInitScript(({ asks, hold }) => {
  const w = window as unknown as { __asks: typeof asks; __tookOver: unknown[]; __releaseTakeOver?: () => void };
  w.__asks = asks;
  w.__tookOver = [];
  Object.assign(window, { __connectionsFixture: async (method: string, input: unknown) => {
    if (method === 'notification.pending_asks') return { result: { asks: w.__asks } };
    if (method !== 'ai_automation.case.take_over') return undefined;
    w.__tookOver.push(input);
    if (hold) await new Promise<void>((resolve) => { w.__releaseTakeOver = resolve; });
    const case_id = (input as { case_id: string }).case_id;
    const withdrawn = w.__asks.filter((ask) => ask.ai_automation?.case_id === case_id).length;
    w.__asks = w.__asks.filter((ask) => ask.ai_automation?.case_id !== case_id);
    return { result: { case: { case_id }, withdrawn, drafts: 1, dropped: 0 } };
  } });
}, { asks: asks as typeof ASKS, hold });

// The server's answers must be in place before the app starts, so each test opens the page itself, and
// `installFullAppHooks` (which opens it first) is not used; its check that nothing threw on the page is kept.
const pageErrors: Error[] = [];
test.beforeEach(({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (err) => pageErrors.push(err));
});
test.afterEach(() => {
  expect(pageErrors, `uncaught page errors: ${pageErrors.map((err) => err.message).join(' | ')}`).toHaveLength(0);
});

const tookOver = (page: Page) => page.evaluate(() => (window as unknown as { __tookOver: unknown[] }).__tookOver);
const focusedCard = (page: Page) => page.evaluate(() => {
  const active = document.activeElement;
  return active?.closest('[data-recued-approvals-focus]')?.getAttribute('data-recued-approvals-focus')
    ?? active?.tagName ?? null;
});

for (const width of [280, 1280]) {
  test('an AI automation\'s ask: its reply whole, why it asks, and Take over as it is heard, at width ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await install(page);
      await page.goto(`${HARNESS_URL}#approvals`);
      await page.waitForFunction(() => window.__app?.ready === true);
      if (width === 1280) await page.locator('[data-recued-approvals-queue-key="ask:ask-reply"]').click();
      const card = page.locator('[data-recued-approvals-focus="ask-reply"]');
      await expect(card.getByText('Your AI automation wants to reply to an email.', { exact: true })).toBeVisible();

      // The reply as the server gives it, its line breaks drawn: the text's copy was cut to one line.
      const reply = card.locator('[data-recued-ask-summary] dd').first();
      expect(await reply.evaluate((el) => (el as HTMLElement).innerText)).toBe(REPLY);
      const why = card.locator('[data-recued-ask-why]');
      await expect(why.locator('dt')).toHaveText(REASONS.map((row) => row.label));
      await expect(why.locator('dd').last()).toHaveText(REASONS[1]!.value);
      // Its ids wait behind a closed disclosure, and nothing of the text is said twice.
      const technical = card.locator('[data-recued-ask-details]');
      await expect(technical).not.toHaveAttribute('open');
      await expect(technical.locator('summary')).toHaveText('The technical bits (4)');
      await expect(card).not.toContainText('Technical: tool');
      await expect(card).not.toContainText('- Why:');

      const takeOver = card.getByRole('button', { name: `Take over: ${NAME}`, exact: true });
      await expect(takeOver).toBeVisible();
      await expect(takeOver).toHaveAccessibleDescription(
        'You answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
      await expect(card.getByRole('link', { name: `Change it in Chat: ${NAME}`, exact: true }))
        .toHaveAttribute('href', '#chat/session/chat_1/plan/plan-reply');
      // Every control can be reached and pressed, and the page does not scroll sideways.
      const box = await takeOver.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(24);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      // The case's other ask says why too; an ask of no case offers no Take over.
      await expect(page.locator('[data-recued-ask-take-over]')).toHaveCount(2);
      await expect(page.locator('[data-recued-ask-take-over="ask-other"]')).toHaveCount(0);
    });
}

test('Take over is held through a repaint, then withdraws the case\'s asks and says so, with its Chat',
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page, true);
    await page.goto(`${HARNESS_URL}#approvals`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const card = page.locator('[data-recued-approvals-focus="ask-reply"]');
    const reads = await page.evaluate(() => window.__app.rpcCallCount('notification.pending_asks'));

    await card.getByRole('button', { name: `Take over: ${NAME}`, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => tookOver(page)).toEqual([{ case_id: 'case_1' }]);
    // Another ask arrives meanwhile: the list is read and drawn again, and the owner is still on the button.
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'notification.ask', ask_id: 'ask-live', title: 'Another decision', text: 'Waits too.',
      options: [{ id: 'ok', label: 'OK' }], cursor: 91 } }));
    await page.waitForFunction((previous) => window.__app.rpcCallCount('notification.pending_asks') > previous, reads);
    const busy = card.getByRole('button', { name: `Taking over…: ${NAME}`, exact: true });
    await expect(busy).toBeFocused();
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(card.getByRole('button', { name: `Approve: ${NAME}`, exact: true })).toHaveAttribute('aria-disabled', 'true');
    // Pressed again while it runs, nothing more is sent.
    await page.keyboard.press('Enter');

    await page.evaluate(() => (window as unknown as { __releaseTakeOver: () => void }).__releaseTakeOver());
    await expect(page.locator('[data-recued-approvals-focus="ask-reply"]')).toHaveCount(0);
    await expect(page.locator('[data-recued-approvals-focus="ask-task"]')).toHaveCount(0);
    await expect(page.locator('[data-recued-approvals-focus="ask-other"]')).toBeVisible();
    expect(await tookOver(page)).toEqual([{ case_id: 'case_1' }]);
    const said = page.locator('[data-recued-approvals-case-taken]');
    await expect(said).toBeVisible();
    await expect(said).toHaveAttribute('role', 'status');
    await expect(said).toContainText('Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.');
    // The owner is not left on nothing: focus moves on to the next decision.
    await expect.poll(() => focusedCard(page)).toBe('ask-other');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await said.getByRole('link', { name: 'Open its Chat', exact: true }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#chat/session/chat_1');
  });

test('the tray says why an AI automation asks, keeps its reply\'s line breaks, and Take over there withdraws the case',
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page);
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.locator('[data-action="open-attention"]').click();
    const row = page.locator('[data-recued-attention-gateway-ask="ask-reply"]');
    await expect(row).toBeVisible();

    const why = row.locator('[data-recued-attention-gateway-ask-why="ask-reply"]');
    await expect(why.locator('summary')).toHaveText('Why it asks (2)');
    await expect(why).not.toHaveAttribute('open');
    await why.locator('summary').click();
    await expect(why.locator('dt')).toHaveText(REASONS.map((each) => each.label));
    const reply = row.locator('[data-recued-attention-gateway-ask-details] dd').first();
    expect(await reply.evaluate((el) => (el as HTMLElement).innerText)).toBe(REPLY);
    await expect(row).not.toContainText('- Reply:');

    await row.getByRole('button', { name: `Take over: ${NAME}`, exact: true }).click();
    await expect.poll(() => tookOver(page)).toEqual([{ case_id: 'case_1' }]);
    await expect(row).toHaveCount(0);
    await expect(page.locator('[data-recued-attention-gateway-ask="ask-task"]')).toHaveCount(0);
    await expect(page.locator('[data-recued-attention-gateway-ask="ask-other"]')).toBeVisible();
    const said = page.locator('[data-recued-attention-case-taken]');
    await expect(said).toContainText('Taken over: 2 asks withdrawn, and the reply among them is kept in its Chat as a draft.');
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Its Chat, from the tray: the tray closes as the Chat opens.
    await said.getByRole('link', { name: 'Open its Chat', exact: true }).click();
    await expect(page.locator('[data-recued-attention-dialog]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#chat/session/chat_1');
  });

/** D-410 slice 4b — an AI automation's ask names the automation and its case, linked to the case's Chat, and links the
 *  email its reply answers (§15.5, §17.1). What only a browser shows: a long case name wraps inside the card and the
 *  tray, each link is as tall as a thumb needs, and following one lands where it says. */
const LONG_CASE = 'Ana asks whether the shop opens on the Saturday before the long weekend, and whether parking is free';
const EMAIL_HREF = '#data/mail/record/work/mail%3Aabc';
const NAMED_ASKS = [
  {
    ...ASKS[0]!,
    text: ASKS[0]!.text.replace('Your AI automation wants', 'Your AI automation “Front desk” wants'),
    ai_automation: { ...ASKS[0]!.ai_automation!, case_title: LONG_CASE, record: { kind: 'email', slug: 'work', record_id: 'mail:abc' } },
  },
  // A task's card cannot change it, so its text names the case in a sentence of its own, as the gateway writes it.
  {
    ...ASKS[1]!,
    text: ASKS[1]!.text.replace('\n\nApprove?', `\n\nIts case is the chat “${LONG_CASE}” in Recued.\n\nApprove?`),
    ai_automation: { ...ASKS[1]!.ai_automation!, case_title: LONG_CASE },
  },
  ASKS[2]!,
];

for (const width of [390, 1280]) {
  test('D-410 slice 4b — an AI automation\'s ask names its case and links its Chat and its email, at width ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await install(page, false, NAMED_ASKS);
      await page.goto(`${HARNESS_URL}#approvals`);
      await page.waitForFunction(() => window.__app?.ready === true);
      if (width === 1280) await page.locator('[data-recued-approvals-queue-key="ask:ask-reply"]').click();
      const card = page.locator('[data-recued-approvals-focus="ask-reply"]');
      await expect(card.getByText('Your AI automation “Front desk” wants to reply to an email.', { exact: true })).toBeVisible();
      const caseLink = card.getByRole('link', { name: `Its case: “${LONG_CASE}”`, exact: true });
      await expect(caseLink).toHaveAttribute('href', '#chat/session/chat_1');
      const email = card.getByRole('link', { name: `Open the email it answers: ${NAME}`, exact: true });
      await expect(email).toHaveText('Open the email');
      await expect(email).toHaveAttribute('href', EMAIL_HREF);
      // As tall as the page's other controls, inside the page, which does not scroll sideways.
      const tall = width <= 640 ? 44 : 40;
      for (const link of [caseLink, email]) {
        const box = await link.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(tall);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await caseLink.click();
      await expect.poll(() => page.evaluate(() => location.hash)).toBe('#chat/session/chat_1');
    });
}

test('D-410 slice 4b — the tray names the case, linked to its Chat, and opens the email; each closes the tray',
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page, false, NAMED_ASKS);
    await page.goto(HARNESS_URL);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.locator('[data-action="open-attention"]').click();
    const row = page.locator('[data-recued-attention-gateway-ask="ask-reply"]');
    const caseLink = row.getByRole('link', { name: `Its case: “${LONG_CASE}”`, exact: true });
    await expect(caseLink).toHaveAttribute('href', '#chat/session/chat_1');
    const email = row.getByRole('link', { name: `Open the email it answers: ${NAME}`, exact: true });
    await expect(email).toHaveAttribute('href', EMAIL_HREF);
    for (const link of [caseLink, email]) {
      const box = await link.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(36);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }
    // The reply's Chat is named by that line and linked by "Change it in Chat": its text's sentence is not said again.
    await expect(row).not.toContainText('To change it first');
    // A task names its case by the same line, in place of its text's sentence, which is not said twice.
    const task = page.locator('[data-recued-attention-gateway-ask="ask-task"]');
    await expect(task.getByRole('link', { name: `Its case: “${LONG_CASE}”`, exact: true })).toBeVisible();
    await expect(task).not.toContainText('Its case is the chat');
    await expect(task.locator('[data-recued-attention-gateway-ask-record-link]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await email.click();
    await expect(page.locator('[data-recued-attention-dialog]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(EMAIL_HREF);
  });

/** D-410 slice 4a, part 2's last step — every ask of one kind, approved at once (§15.5; ruling 14). Two replies of one
 *  kind (the automation, the term, the case's rank) and an ask of no case; the server approves what it is sent. */
const KIND = { key: '["dish_1","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };
const BO_REPLY = 'Hello Bo,\n\nYes, we deliver on Fridays.\n\nThanks!';
const replyAsk = (ask_id: string, to: string, thread: string, reply: string, case_id: string, created_at: number) => ({
  ask_id, title: NAME, created_at,
  text: [
    'Your AI automation wants to reply to an email.',
    'Write actions change data outside Recued, so Recued held it for you.',
    'Technical: tool case.reply.',
    '',
    `- Reply: ${reply.replace(/\s+/g, ' ')}`,
    `- To: ${to}`,
    `- Thread: ${thread}`,
    '',
    ...REASONS.map((row) => `- ${row.label}: ${row.value}`),
    '',
    'Approve?',
  ].join('\n'),
  options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
  details: [{ label: 'Reply', value: reply, ai_written: true }, { label: 'To', value: to }, { label: 'Thread', value: thread }],
  ai_automation: { case_id, chat_session_id: `chat-${case_id}`, why: WHY, kind: KIND },
});
const KIND_ASKS = [
  replyAsk('ask-ana', 'ana@shop.example', '“Quick question”', REPLY, 'case_1', 1_699_999_990_000),
  replyAsk('ask-bo', 'bo@shop.example', '“Delivery”', BO_REPLY, 'case_2', 1_699_999_991_000),
  ASKS[2]!,
];
const installKind = (page: Page) => page.addInitScript(({ asks }) => {
  const w = window as unknown as { __asks: typeof asks; __approvedKind: unknown[] };
  w.__asks = asks;
  w.__approvedKind = [];
  Object.assign(window, { __connectionsFixture: async (method: string, input: unknown) => {
    if (method === 'notification.pending_asks') return { result: { asks: w.__asks } };
    if (method !== 'ai_automation.asks.approve') return undefined;
    w.__approvedKind.push(input);
    const ids = (input as { ask_ids: string[] }).ask_ids;
    w.__asks = w.__asks.filter((ask) => !ids.includes(ask.ask_id));
    return { result: { approved: ids, not_approved: [] } };
  } });
}, { asks: KIND_ASKS });
const approvedKind = (page: Page) => page.evaluate(() => (window as unknown as { __approvedKind: unknown[] }).__approvedKind);

for (const width of [390, 1280]) {
  test('every ask of one kind: reviewed in one place, each reply whole, approved as ticked, at width ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await installKind(page);
      await page.goto(`${HARNESS_URL}#approvals`);
      await page.waitForFunction(() => window.__app?.ready === true);
      if (width === 1280) await page.locator('[data-recued-approvals-queue-key="ask:ask-ana"]').click();
      const card = page.locator('[data-recued-approvals-focus="ask-ana"]');
      const row = card.locator('[data-recued-approvals-ask-kind]');
      await expect(row).toContainText('2 asks of this kind: Reply, in Routine cases, by Front desk.');
      const review = row.getByRole('button', { name: 'Review all 2', exact: true });
      await expect(review).toBeVisible();
      const box = await review.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(24);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      // An ask of no case offers none.
      await expect(page.locator('[data-recued-approvals-focus="ask-other"] [data-recued-approvals-ask-kind]')).toHaveCount(0);

      // Closed with Escape, nothing is sent and the owner is back on the button.
      await review.click();
      const dialog = page.getByRole('dialog', { name: 'Approve every ask of one kind' });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(review).toBeFocused();
      expect(await approvedKind(page)).toEqual([]);

      await review.click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Reply, in Routine cases, by Front desk.');
      const ana = dialog.getByRole('checkbox', { name: 'To: ana@shop.example · Thread: “Quick question”', exact: true });
      const bo = dialog.getByRole('checkbox', { name: 'To: bo@shop.example · Thread: “Delivery”', exact: true });
      await expect(ana).toBeChecked();
      await expect(bo).toBeChecked();
      // Each reply whole, its line breaks drawn, oldest first.
      const replies = dialog.locator('[data-recued-ask-kind-item] > div');
      expect(await replies.evaluateAll((els) => els.map((el) => (el.lastElementChild as HTMLElement).innerText)))
        .toEqual([REPLY, BO_REPLY]);
      // It fits the page: nothing sideways, in the dialog or behind it.
      const frame = await dialog.boundingBox();
      expect(frame!.x).toBeGreaterThanOrEqual(0);
      expect(frame!.x + frame!.width).toBeLessThanOrEqual(width);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      await bo.uncheck();
      const approve = dialog.getByRole('button', { name: 'Approve 1', exact: true });
      // Filled as the card's Approve is, and unlike Cancel.
      const fill = (el: Element) => getComputedStyle(el).backgroundColor;
      const cardFill = await card.locator('[data-recued-ask-option="approve"]').evaluate(fill);
      expect(await approve.evaluate(fill)).toBe(cardFill);
      expect(await dialog.getByRole('button', { name: 'Cancel', exact: true }).evaluate(fill)).not.toBe(cardFill);
      await approve.click();
      await expect(dialog).toHaveCount(0);
      expect(await approvedKind(page)).toEqual([{ ask_ids: ['ask-ana'] }]);
      await expect(page.locator('[data-recued-approvals-focus="ask-ana"]')).toHaveCount(0);
      // Bo's, unticked, still waits on its own card, now alone of its kind.
      if (width === 1280) await page.locator('[data-recued-approvals-queue-key="ask:ask-bo"]').click();
      const left = page.locator('[data-recued-approvals-focus="ask-bo"]');
      await expect(left).toBeVisible();
      await expect(left.locator('[data-recued-approvals-ask-kind]')).toHaveCount(0);
      const said = page.locator('[data-recued-approvals-kind-approved]');
      await expect(said).toHaveAttribute('role', 'status');
      await expect(said).toHaveText('Approved 1 ask: Reply, in Routine cases, by Front desk.');
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
}
