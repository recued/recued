import { expect, test, type Page } from '@playwright/test';
import type { YoursCommand } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — the one question after a pursuit is added in the app, on the page: that
 *  it comes, where, what a repaint and a refusal leave of it, and that it interrupts nothing. What it says and sends is
 *  `pursuit-messages.test.ts`; what the server does, `d-343-pursuit-messages.test.ts`. */
const PLACES = [['ui', true], ['bridge', true], ['telegram', true], ['slack', true], ['email', false]] as const;
const setUp = async (page: Page, options: { answer?: (command: YoursCommand) => unknown; hold?: Promise<void> } = {}) => {
  const sent: YoursCommand[] = []; let asked: string | undefined;
  await page.exposeFunction('__pursuitMessagesRpc', async (method: string, args: unknown) => {
    if (method === 'server.getLLMConfig') return { result: { config: { slot_1: { provider: 'deepseek', model: 'deepseek-chat', has_key: true } }, supports: {} } };
    if (method === 'notifications.describe') return { result: { rows: PLACES.map(([channel, ready]) => ({ channel, ready, capability: 'inline',
      notification: true, approval: false, notification_togglable: true, approval_togglable: false })) } };
    const command = args as YoursCommand;
    if (method !== 'yours.change' || !command.action.startsWith('pursuit_messages.')) return undefined;
    sent.push(command);
    const answer = options.answer?.(command); if (answer !== undefined) return answer;
    const offered = { morning: '08:00', evening: '21:00', time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    if (command.action === 'pursuit_messages.offer') {
      await options.hold;
      if (asked !== undefined) return { result: { message: '' } };
      asked = command.id; return { result: { message: '', pursuit_messages: offered } };
    }
    return { result: { message: 'On.', pursuit_messages: offered } };
  });
  await page.addInitScript(() => { Object.assign(window, { __connectionsFixture: (window as unknown as Record<string, unknown>).__pursuitMessagesRpc }); });
  await page.goto(`${HARNESS_URL}?yours=demo#yours/pursuits`);
  const route = page.locator('[data-recued-yours]');
  const add = async (name: string) => {
    await route.getByRole('button', { name: 'Add pursuit', exact: true }).click();
    await route.getByLabel('What you are working toward', { exact: true }).fill(name);
    await route.locator('[data-yours-editor-actions]').getByRole('button', { name: 'Add pursuit', exact: true }).click();
    await expect(route.locator('[data-yours-pursuit-editor]')).toHaveCount(0);
  };
  const question = route.locator('[data-yours-pursuit-messages]');
  return { route, sent, add, question, status: route.locator('[data-yours-status]'),
    yes: question.getByRole('button', { name: 'Turn both on', exact: true }), no: question.getByRole('button', { name: 'No thanks', exact: true }) };
};

for (const width of [390, 1280]) {
  test(`after a pursuit is added, one yes turns both on for the place the owner picks (${String(width)}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    const f = await setUp(page);
    await f.add('Learn piano');
    const heading = f.question.getByRole('heading', { name: 'Want a small idea in the morning and a short check-in in the evening?', exact: true });
    await expect(heading).toBeFocused();
    await expect(f.question.getByLabel('Morning idea', { exact: true })).toHaveValue('08:00');
    await expect(f.question.getByLabel('Evening check-in', { exact: true })).toHaveValue('21:00');
    // The Browser Bridge takes no message, and email is not set up.
    await expect(f.question.getByLabel('Send both to', { exact: true }).locator('option')).toHaveText(['Choose where', 'The app', 'Telegram', 'Slack']);
    // All of it can be seen, and nothing makes the page scroll sideways.
    const box = (await f.question.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(f.yes).toBeInViewport();
    // No place picked: said at its field, and nothing goes.
    await f.yes.click();
    await expect(f.question.getByText('Choose where to send them.', { exact: true })).toBeVisible();
    await expect(f.question.getByLabel('Send both to', { exact: true })).toBeFocused();
    await f.question.getByLabel('Send both to', { exact: true }).selectOption('telegram');
    await f.question.getByLabel('Morning idea', { exact: true }).fill('07:15');
    // A repaint keeps what was picked.
    await f.route.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(f.question.getByLabel('Morning idea', { exact: true })).toHaveValue('07:15');
    await expect(f.question.getByLabel('Send both to', { exact: true })).toHaveValue('telegram');
    await f.yes.click();
    await expect(f.question).toHaveCount(0);
    await expect(f.status).toHaveText('Both are on, sent to Telegram. You can change or stop them in Today, under Daily stream.');
    const id = (f.sent[0] as { id: string }).id;
    expect(f.sent).toEqual([{ action: 'pursuit_messages.offer', id }, { action: 'pursuit_messages.turn_on', id, morning: '07:15', evening: '21:00', channel: 'telegram' }]);
    // The pursuit is in the list, whatever came of the question.
    await expect(f.route.getByText('Learn piano', { exact: true }).first()).toBeVisible();
  });
}

test('a refusal keeps the question and what was picked, a no takes it away, and another pursuit brings none', async ({ page }) => {
  let refuse = true;
  const f = await setUp(page, { answer: command => command.action === 'pursuit_messages.turn_on' && refuse
    ? { error: { code: 'bad_request', message: 'Your daily messages were changed in the meantime, so they were left as they are.' } } : undefined });
  await f.add('Learn piano');
  await f.question.getByLabel('Send both to', { exact: true }).selectOption('in_app');
  await f.yes.click();
  await expect(f.route.locator('[data-yours-error]')).toContainText('left as they are');
  await expect(f.question.getByLabel('Send both to', { exact: true })).toHaveValue('in_app');
  await expect(f.yes).toBeEnabled();
  refuse = false;
  await f.no.click();
  await expect(f.question).toHaveCount(0);
  await expect(f.status).toHaveText('Left off. You can turn them on later in Today, under Daily stream.');
  await expect(f.route.locator('[data-yours-error]')).toBeEmpty();
  expect(f.sent.map(command => command.action)).toEqual(['pursuit_messages.offer', 'pursuit_messages.turn_on']);
  await f.add('Run a 10k');
  await expect.poll(() => f.sent.length).toBe(3);
  await expect(f.question).toHaveCount(0);
});

test('a question that comes while the owner is writing the next pursuit waits until that form is done', async ({ page }) => {
  let release = () => {}; const hold = new Promise<void>(resolve => { release = resolve; });
  const f = await setUp(page, { hold });
  await f.add('Learn piano');
  await f.route.getByRole('button', { name: 'Add pursuit', exact: true }).click();
  const name = f.route.getByLabel('What you are working toward', { exact: true });
  await name.fill('Run a 1');
  release();
  await expect.poll(() => f.sent.length).toBe(1);
  await name.pressSequentially('0k');
  await expect(name).toHaveValue('Run a 10k'); await expect(name).toBeFocused();
  await expect(f.question).toHaveCount(0);
  page.once('dialog', dialog => { void dialog.accept(); });
  await f.route.locator('[data-yours-editor-actions]').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(f.question).toBeVisible();
});
