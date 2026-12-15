import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AiAutomationDigestChoice, SituationCloseDayStatus } from '@recued/contracts';

/** D-340 slice 2 (§3.1, §3.7; rulings 10, 11) — the streams' settings, opened over Today: Daily and
 *  Weekly tabs, each its own schedule with its parts and channels, a preview with the full text on
 *  request, and a tab for Close the day. The harness keeps the server in memory, and declares
 *  `window.__stream`. */
const open = async (page: Page, closeDay?: SituationCloseDayStatus, automations?: AiAutomationDigestChoice) => {
  await page.goto('/stream-harness.html'); await page.waitForFunction(() => window.__stream !== undefined);
  if (closeDay) await page.evaluate(status => window.__stream.setCloseDay(status), closeDay);
  if (automations) await page.evaluate(choice => window.__stream.setAutomations(choice), automations);
  await page.getByRole('button', { name: 'Daily stream', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Daily stream' });
  await expect(dialog.getByRole('tab', { name: 'Daily · On' })).toBeVisible();
  return dialog;
};
const streamAction = (dialog: Locator, name: 'Save' | 'Send now') =>
  dialog.locator('[data-stream-actions]').getByRole('button', { name, exact: true });

test('opens over Today with a tab for each stream, each saying whether it is on, the arrow keys moving between them', async ({ page }) => {
  const dialog = await open(page);
  await expect(dialog.getByRole('tab', { name: 'Daily · On' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('tab', { name: 'Weekly · On' })).toHaveAttribute('aria-selected', 'false');
  await expect(dialog.getByRole('tabpanel', { name: 'Daily · On' })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Daily · On' }).focus(); await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('tab', { name: 'Weekly · On' })).toBeFocused();
  await expect(dialog.getByRole('tabpanel', { name: 'Weekly · On' })).toBeVisible();
  await expect(dialog.getByRole('tabpanel', { name: 'Daily · On' })).toBeHidden();
  // The weekly one goes on a day, and looks at least a week ahead; Due today is the daily one's.
  const weekly = dialog.getByRole('tabpanel', { name: 'Weekly · On' });
  await expect(weekly.getByLabel('Day', { exact: true })).toHaveValue('1');
  await expect(weekly.getByLabel('Looks ahead', { exact: true }).locator('option')).toHaveText(['7 days', '14 days']);
  await expect(weekly.getByLabel('Due today', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('keeps stream actions available while scrolling and retries the same changed fields', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const time = daily.getByLabel('Starts preparing at', { exact: true });
  const save = streamAction(dialog, 'Save');
  await time.fill('06:45');
  await daily.getByLabel('Coming up', { exact: true }).check();
  await daily.getByText('Private items, such as how you slept', { exact: false }).evaluate(node => node.scrollIntoView({ block: 'start' }));
  await expect(time).not.toBeInViewport();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(streamAction(dialog, 'Send now')).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => { window.__stream.fail.save = 'The schedule was refused.'; });
  await save.press('Enter');
  const failure = dialog.getByRole('alert').filter({ hasText: 'The schedule was refused.' });
  await expect(failure).toBeInViewport();
  await expect(time).toHaveValue('06:45');
  await expect(daily.getByLabel('Coming up', { exact: true })).toBeChecked();
  await expect(save).toBeFocused();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([]);
  await save.press('Enter');
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { time: '06:45', coming_up: true } }]);
  await daily.getByLabel('Send me my day', { exact: true }).uncheck();
  await save.press('Enter');
  await expect(dialog.getByRole('tab', { name: 'Daily · Off' })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'daily', settings: { enabled: false } });
});

test('offers AI suggestions only with the Agenda, and Due today only without it', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await expect(daily.getByLabel('AI suggestions', { exact: true })).toBeVisible();
  await expect(daily.getByLabel('Due today', { exact: true })).toBeHidden();
  // Checked, then the Agenda goes: they look the Agenda over, so they go with it and are not saved on.
  await daily.getByLabel('AI suggestions', { exact: true }).check();
  await daily.getByLabel('Agenda', { exact: true }).uncheck();
  await expect(daily.getByLabel('AI suggestions', { exact: true })).toBeHidden();
  await expect(daily.getByLabel('Due today', { exact: true })).toBeVisible();
  await daily.getByLabel('Due today', { exact: true }).check();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { agenda: false, due_today: true } }]);
});

// D-340 slice 5 (§3.4) — one switch, saying where they will be named.
test('includes private items by one switch, which says where they will be named', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const box = daily.getByLabel('Include private items', { exact: true });
  await expect(box).not.toBeChecked();
  await expect(daily).toContainText('Private items, such as how you slept or a passport’s expiry, will be named in the channels this goes to, Close the day included.');
  await box.check();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { include_private: true } }]);
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  await expect(dialog.getByRole('tabpanel', { name: 'Weekly · On' }))
    .toContainText('Private items, such as how you slept or a passport’s expiry, will be named in the channels this goes to.');
});

// D-340 slice 3 (§3.1) — the day's reminders inside the daily stream that lists that day.
test('offers the day\'s reminders in a daily stream that lists today, which then leaves Due today out', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const box = daily.getByLabel('Reminders from Yours', { exact: true });
  await expect(box).toBeVisible(); await expect(box).not.toBeChecked();
  await expect(daily).toContainText('The reminders due that day, each with its buttons, in this message instead of one by one.');
  // Without the Agenda, Due today is offered until the reminders are.
  await daily.getByLabel('Agenda', { exact: true }).uncheck();
  await expect(daily.getByLabel('Due today', { exact: true })).toBeVisible();
  await box.check();
  await expect(daily.getByLabel('Due today', { exact: true })).toBeHidden();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { agenda: false, reminders: true } }]);
  // A stream that lists tomorrow goes the evening before: no reminders in it.
  await daily.getByLabel('Which day', { exact: true }).selectOption('tomorrow');
  await expect(box).toBeHidden();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'daily', settings: { day: 'tomorrow', reminders: false } });
  // The weekly stream carries none.
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  await expect(dialog.getByRole('tabpanel', { name: 'Weekly · On' }).getByLabel('Reminders from Yours', { exact: true })).toHaveCount(0);
});

test('a server from before reminders and private items offers neither, and a save sends it nothing it does not know', async ({ page }) => {
  await page.goto('/stream-harness.html?older=1'); await page.waitForFunction(() => window.__stream !== undefined);
  await page.getByRole('button', { name: 'Daily stream', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Daily stream' });
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await expect(daily.getByLabel('Starts preparing at', { exact: true })).toHaveValue('07:00');
  await expect(daily.getByLabel('Reminders from Yours', { exact: true })).toBeHidden();
  await expect(daily.getByLabel('Include private items', { exact: true })).toBeHidden();
  await daily.getByLabel('Starts preparing at', { exact: true }).fill('06:45');
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { time: '06:45' } }]);
});

// 2026-12-05 (the owner: "add the notes box and read-only view to the list", then "go ahead with item 7") — the owner's
//   own words for the AI suggestions, after Recued's rules, and the request as it runs, to read and not to edit.
test('takes my notes for the AI suggestions, after Recued\u2019s rules, and shows what the AI is told', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const notes = daily.getByLabel('My notes for suggestions', { exact: true });
  const told = daily.getByText('What the AI is told', { exact: true });
  // With the AI suggestions only.
  await expect(notes).toBeHidden();
  await expect(told).toBeHidden();
  await daily.getByLabel('AI suggestions', { exact: true }).check();
  await expect(notes).toBeVisible();
  await expect(daily.getByText('Added after Recued\u2019s own rules for the suggestions, which hold where the two differ', { exact: false })).toBeVisible();
  expect(await notes.getAttribute('maxlength')).toBe('500');
  await notes.fill('  Keep it short. Nothing before 8:00.  ');
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { suggestions: true, suggestions_notes: 'Keep it short. Nothing before 8:00.' } }]);
  // The request as it runs now, the notes at its end: text to read, nothing to edit.
  await told.click();
  const text = daily.locator('[data-stream-prompt]');
  await expect(text).toContainText('If nothing is worth suggesting, say so in one line.');
  await expect(text).toContainText('My notes: Keep it short. Nothing before 8:00.');
  expect(await text.evaluate((node) => node.tagName === 'P' && !(node as HTMLElement).isContentEditable)).toBe(true);
  // The AI suggestions off: the notes go with them.
  await daily.getByLabel('AI suggestions', { exact: true }).uncheck();
  await expect(notes).toBeHidden();
  await expect(told).toBeHidden();
});

test('a server from before notes for the AI suggestions offers no box and no request, and a save sends neither', async ({ page }) => {
  await page.goto('/stream-harness.html?older=1'); await page.waitForFunction(() => window.__stream !== undefined);
  await page.getByRole('button', { name: 'Daily stream', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Daily stream' });
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await daily.getByLabel('AI suggestions', { exact: true }).check();
  await expect(daily.getByLabel('My notes for suggestions', { exact: true })).toBeHidden();
  await expect(daily.getByText('What the AI is told', { exact: true })).toBeHidden();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { suggestions: true } }]);
});

test('sends to every channel set up, or only those picked, and never to none', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await expect(daily.getByLabel('Every channel you set up', { exact: true })).toBeChecked();
  await expect(daily.getByLabel('Telegram', { exact: true })).toBeHidden();
  await daily.getByLabel('Only these', { exact: true }).check();
  await daily.getByLabel('The app', { exact: true }).uncheck();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([{ stream: 'daily', settings: { channels: ['telegram'] } }]);
  await daily.getByLabel('Telegram', { exact: true }).uncheck();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Pick a channel, or send it to every channel you set up.' })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves)).toHaveLength(1);
});

test('previews its next message, the full text on request, and Send now asks the server to check', async ({ page }) => {
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const next = daily.locator('[data-stream-next]');
  await expect(next).toContainText('· 1 that holds today, 2 agenda items, 1 coming up');
  await expect(next).toContainText('Next: ');
  await expect(daily.getByText('13:00 Lunch with Sam', { exact: false })).toBeHidden();
  await daily.getByText('Show the full text', { exact: true }).click();
  await expect(daily.locator('[data-stream-text]')).toHaveText(/^Short night · Oura ring\s+Agenda\s+07:00 Run 5 km/u);
  await streamAction(dialog, 'Send now').click();
  await expect(dialog.getByText('Checked. It is sent only when something is on.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.sends)).toEqual(['daily']);
  // The weekly one, off its Agenda and with nothing changed: nothing to send yet.
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  await expect(dialog.getByRole('tabpanel', { name: 'Weekly · On' }).locator('[data-stream-next]')).toContainText('nothing to send yet');
});

test('what it sent links as it did: a birthday\'s name to its contact, a digest\'s sentence to its automation\'s log at what it '
  + 'counted, the rest text (D-410 slice 10)', async ({ page }) => {
  await page.goto('/stream-harness.html'); await page.waitForFunction(() => window.__stream !== undefined);
  const text = ['Agenda', 'Birthday: Ilsa Varga', '', 'Your AI automations, the last 24 hours',
    'Front desk: On its own, it sent outside 3 times. 2 cases resolved. It refused 1 call its grid does not allow.'].join('\n');
  await page.evaluate(sentText => window.__stream.setSent('daily', {
    at: Date.parse('2026-11-09T07:00:00Z'), mode: 'stream', text: sentText, delivered_to: ['in_app'],
    mentions: [{ text: 'Ilsa Varga', ref: { collection: 'contact', id: 'contact-ilsa' } },
      { text: 'On its own, it sent outside 3 times', ref: { collection: 'ai_automation_log', id: 'dsh_desk.on_its_own.day.1762671600000' } },
      { text: 'It refused 1 call its grid does not allow', ref: { collection: 'ai_automation_log', id: 'dsh_desk.refused.day.1762671600000' } }] }), text);
  // As `open` opens it, once the server keeps what it sent.
  await page.getByRole('button', { name: 'Daily stream', exact: true }).click();
  const daily = page.getByRole('dialog', { name: 'Daily stream' }).getByRole('tabpanel', { name: 'Daily · On' });
  await daily.getByText('What it sent', { exact: true }).click();
  const sentText = daily.locator('[data-stream-results] .sd-sent');
  await expect(sentText).toHaveText(text);
  const links = sentText.locator('a[data-recued-mention]');
  await expect(links).toHaveCount(3);
  expect(await links.evaluateAll(anchors => anchors.map(anchor => [anchor.textContent, anchor.getAttribute('href')]))).toEqual([
    ['Ilsa Varga', '#data/contact/contact-ilsa'],
    ['On its own, it sent outside 3 times', '#automation/dishes/dsh_desk/log/on_its_own/day/1762671600000'],
    ['It refused 1 call its grid does not allow', '#automation/dishes/dsh_desk/log/refused/day/1762671600000'],
  ]);
  // In the page's accent, never the browser's own blue.
  const accent = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.color = 'var(--accent)';
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(await links.evaluateAll(anchors => anchors.map(anchor => getComputedStyle(anchor).color))).toEqual([accent, accent, accent]);
});

test('keeps evening schedule and email reply recovery accessible in the Close the day tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const at = Date.parse('2026-11-09T21:00:00Z');
  const sent = { at, mode: 'close_day', delivered_to: ['email'],
    text: ['Close the day', ...Array.from({ length: 20 }, (_, i) => `Agenda item ${i + 1}`)].join('\n') };
  const dialog = await open(page, {
    settings: { enabled: true, time: '21:00' }, last_run: { ...sent, state: 'sent' }, last_sent: sent,
    pending: 0, uncertain: 0, next_at: at + 86_400_000, time_zone: 'UTC',
    email_replies: [{ id: 'reply-1', received_at: at + 600_000, reason: 'retry', session_id: 'chat-1', retry_available: true }],
  });
  const daily = dialog.getByRole('tab', { name: 'Daily · On' });
  const weekly = dialog.getByRole('tab', { name: 'Weekly · On' });
  const closing = dialog.getByRole('tab', { name: 'Close the day', exact: true });
  const evening = dialog.getByRole('tabpanel', { name: 'Close the day', exact: true });
  const save = evening.getByRole('button', { name: 'Save schedule', exact: true });
  const time = evening.getByLabel('Time', { exact: true });
  const recovery = evening.getByRole('button', { name: 'Try opening in Chat', exact: true });
  await expect(closing).toHaveAttribute('aria-selected', 'false');
  await expect(evening).toBeHidden();
  await daily.press('ArrowRight');
  await expect(weekly).toBeFocused();
  await weekly.press('ArrowRight');
  await expect(closing).toBeFocused();
  await expect(evening.getByLabel('Ask me each evening what I did', { exact: true })).toBeChecked();
  await expect(evening).toContainText('sent where your daily stream goes');
  await expect(streamAction(dialog, 'Save')).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Send now', exact: true })).toHaveCount(1);
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(recovery).toBeInViewport({ ratio: 1 });
  await evening.getByText('What it sent', { exact: true }).press('Enter');
  await expect(evening.getByText('Agenda item 20', { exact: false })).toBeVisible();
  await expect(recovery).toBeInViewport({ ratio: 1 });

  await time.fill('22:30');
  await closing.press('ArrowRight');
  await expect(daily).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alert')).toContainText('Your changes are not saved.');
  await daily.press('ArrowLeft');
  await expect(closing).toBeFocused();
  await expect(time).toHaveValue('22:30');
  await expect(evening.getByText('Agenda item 20', { exact: false })).toBeVisible();
  await save.press('Enter');
  await expect(evening.getByRole('status')).toHaveText('Close the day saved.');
  await expect(save).toBeFocused();
  await expect(time).toHaveValue('22:30');
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([]);
});

test('keeps each stream draft and keyboard focus through resize, then warns before discarding', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const narrow = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  const dialog = await open(page);
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  const weekly = dialog.getByRole('tabpanel', { name: 'Weekly · On' });
  const dailyTab = dialog.getByRole('tab', { name: 'Daily · On' });
  const weeklyTab = dialog.getByRole('tab', { name: 'Weekly · On' });
  const dailyTime = daily.getByLabel('Starts preparing at', { exact: true });
  const weeklyTime = weekly.getByLabel('Starts preparing at', { exact: true });
  await dailyTime.fill('06:15');
  await daily.getByLabel('Only these', { exact: true }).check();
  await daily.getByLabel('The app', { exact: true }).uncheck();
  await dailyTab.press('ArrowRight');
  await weekly.getByLabel('Day', { exact: true }).selectOption('3');
  await weeklyTime.fill('08:45');
  await weeklyTime.focus();
  for (const viewport of [narrow, desktop]) {
    await page.setViewportSize(viewport);
    await expect(weeklyTime).toBeFocused();
    await expect(weeklyTime).toHaveValue('08:45');
    await expect(weekly.getByLabel('Day', { exact: true })).toHaveValue('3');
  }
  const save = streamAction(dialog, 'Save');
  await save.focus();
  for (const viewport of [narrow, desktop]) {
    await page.setViewportSize(viewport);
    await expect(save).toBeFocused();
    await expect(save).toBeInViewport();
  }
  await weeklyTab.press('ArrowLeft');
  await expect(dailyTime).toHaveValue('06:15');
  await expect(daily.getByLabel('Telegram', { exact: true })).toBeChecked();
  await expect(daily.getByLabel('The app', { exact: true })).not.toBeChecked();
  expect(await page.evaluate(() => window.__stream.saves)).toEqual([]);

  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.press('Enter');
  await expect(dialog.getByText('Your changes are not saved. Save them, or Close again to leave without them.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.closed)).toBe(0);
  await close.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__stream.closed)).toBe(1);
  // Escape closes one with nothing changed at once.
  await page.getByRole('button', { name: 'Daily stream', exact: true }).press('Enter');
  await expect(dailyTime).toHaveValue('07:00');
  await dailyTab.press('ArrowRight');
  await expect(weeklyTime).toHaveValue('08:00');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Daily stream' })).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('fills the screen and fits it, every control inside', async ({ page }) => {
    const dialog = await open(page);
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    const close = await dialog.getByRole('button', { name: 'Close', exact: true }).boundingBox();
    expect(close!.x + close!.width).toBeLessThanOrEqual(390);
  });
});

/** D-410 slice 10 (§8, §11 Q3, §17.1) — the digest of what the AI automations did: one choice for both tabs, offered while
 *  the server names it. Unchecked, each box says where it goes instead; only a click changes it. */
test('offers what the AI automations did only from a server that names it, checked where it goes, saying where it is when not here', async ({ page }) => {
  const plain = await open(page);
  await expect(plain.getByRole('tabpanel', { name: 'Daily · On' }).getByLabel('What your AI automations did', { exact: true })).toBeHidden();
  const dialog = await open(page, undefined, 'daily');
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await expect(daily.getByLabel('What your AI automations did', { exact: true })).toBeChecked();
  await expect(daily.getByText('what it did on its own in the 24 hours before', { exact: false })).toBeVisible();
  await expect(daily.locator('[data-stream-automations]')).toBeHidden();
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  const weekly = dialog.getByRole('tabpanel', { name: 'Weekly · On' });
  await expect(weekly.getByLabel('What your AI automations did', { exact: true })).not.toBeChecked();
  await expect(weekly.locator('[data-stream-automations]')).toHaveText('It goes in Your day. Checking it here moves it to Your week.');
  // With its message off, it says it comes in one of its own.
  await dialog.getByRole('tab', { name: 'Daily · On' }).click();
  await daily.getByLabel('Send me my day', { exact: true }).uncheck();
  await expect(daily.locator('[data-stream-automations]'))
    .toHaveText('With “Send me my day” off, it comes in a message of its own at this time, on a day it has something to say.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a Save moves it, or turns it off, and the other tab follows; a Save there that did not click it leaves it', async ({ page }) => {
  const dialog = await open(page, undefined, 'daily');
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  // Daily's time changed and not saved: its box was never clicked.
  await daily.getByLabel('Starts preparing at', { exact: true }).fill('06:45');
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  const weekly = dialog.getByRole('tabpanel', { name: 'Weekly · On' });
  await weekly.getByLabel('What your AI automations did', { exact: true }).check();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Weekly stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'weekly', settings: {}, automations: true });
  await dialog.getByRole('tab', { name: 'Daily · On' }).click();
  await expect(daily.getByLabel('What your AI automations did', { exact: true })).not.toBeChecked();
  await expect(daily.locator('[data-stream-automations]')).toHaveText('It goes in Your week. Checking it here moves it to Your day.');
  await expect(daily.getByLabel('Starts preparing at', { exact: true })).toHaveValue('06:45');
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'daily', settings: { time: '06:45' } });
  // Off from where it is: both say so.
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  await weekly.getByLabel('What your AI automations did', { exact: true }).uncheck();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Weekly stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'weekly', settings: {}, automations: false });
  await expect(weekly.locator('[data-stream-automations]')).toHaveText('Off: Recued sends nothing about what they did.');
  await dialog.getByRole('tab', { name: 'Daily · On' }).click();
  await expect(daily.locator('[data-stream-automations]')).toHaveText('Off: Recued sends nothing about what they did.');
  // A click that comes back to where it was saves nothing.
  await daily.getByLabel('What your AI automations did', { exact: true }).check();
  await daily.getByLabel('What your AI automations did', { exact: true }).uncheck();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__stream.saves.length)).toBe(3);
});

test('a box clicked and not saved keeps its click while the other tab saves', async ({ page }) => {
  const dialog = await open(page, undefined, 'daily');
  const daily = dialog.getByRole('tabpanel', { name: 'Daily · On' });
  await daily.getByLabel('What your AI automations did', { exact: true }).uncheck();
  await expect(daily.locator('[data-stream-automations]')).toHaveText('Off: Recued sends nothing about what they did.');
  await dialog.getByRole('tab', { name: 'Weekly · On' }).click();
  const weekly = dialog.getByRole('tabpanel', { name: 'Weekly · On' });
  await weekly.getByLabel('Starts preparing at', { exact: true }).fill('09:15');
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Weekly stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'weekly', settings: { time: '09:15' } });
  await dialog.getByRole('tab', { name: 'Daily · On' }).click();
  await expect(daily.getByLabel('What your AI automations did', { exact: true })).not.toBeChecked();
  await streamAction(dialog, 'Save').click();
  await expect(dialog.getByText('Daily stream saved.', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__stream.saves)).at(-1)).toEqual({ stream: 'daily', settings: {}, automations: false });
});
