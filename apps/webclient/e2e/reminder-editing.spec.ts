import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ReminderView } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installReminderWorkspaceFixture, REMINDER_WORKSPACE_NOW } from './helpers/reminder-workspace-fixture.js';

installFullAppHooks();
test.use({ timezoneId: 'Asia/Tokyo' });
const row = (page: Page) => page.locator('.reminders-list[aria-label] .reminders-row[data-reminder-id="rem-edit"]');
const field = (page: Page, name: string) => row(page).locator(`[data-recued-reminders-field="${name}"]`);
const openReminder = (item: Locator) => item.getByRole('button', { name: /^Open reminder: / }).click();
const detail = (page: Page) => page.locator('[data-recued-reminders] .reminders-detail');
const savedAt = Date.parse('2030-11-03T06:30:12.345Z');

for (const [layout, width] of [['desktop', 1280], ['phone', 390]] as const) {
  test(`reaches the waiting queue, history, and reminder actions on a short ${layout} viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
    const fixture = await installReminderWorkspaceFixture(page, true);
    const firstText = 'Collect the pharmacy order';
    try {
      fixture.seed({ text: firstText, timeZone: 'Asia/Tokyo' });
      for (let i = 1; i < 12; i++) fixture.seed({
        text: `Follow up ${i}`, at: REMINDER_WORKSPACE_NOW + 3_600_000 + i * 8 * 3_600_000,
      });
      fixture.seed({ text: 'Confirm the original order', state: 'delivered' });
      fixture.seed({ text: 'Cancel the duplicate order', state: 'cancelled' });
      await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`);
      await page.waitForFunction(() => window.__app?.ready === true);
      const host = page.locator('[data-recued-reminders]');
      const list = host.getByRole('list', { name: 'Reminders still to ring' });
      const openFirst = list.getByRole('button', { name: `Open reminder: ${firstText}`, exact: true });
      const recent = host.getByRole('button', { name: 'Recent history', exact: true });
      const waiting = host.getByRole('button', { name: 'Waiting', exact: true });
      const select = host.getByRole('button', { name: 'Select', exact: true });
      const search = host.getByRole('searchbox', { name: 'Search reminders' });
      await expect(list.getByRole('listitem')).toHaveCount(12);
      await expect(list.getByRole('heading', { name: 'Today Sunday 1 November', exact: true })).toBeVisible();
      await expect(list.getByRole('heading', { name: 'Monday 2 November', exact: true })).toBeVisible();
      await expect(list.getByRole('listitem').first()).toContainText('11:00 AM EST');
      await expect(openFirst).toBeInViewport({ ratio: 1 });
      await expect(recent).toBeInViewport({ ratio: 1 });
      await expect(list.getByRole('button', { name: 'Edit reminder', exact: true })).toHaveCount(0);
      await expect(host.getByRole('region', { name: 'Bulk reminder actions' })).toHaveCount(0);

      await openFirst.press('Enter');
      await expect(detail(page)).toContainText('Asia/Tokyo');
      await expect(detail(page).getByRole('button', { name: 'Edit reminder', exact: true })).toBeVisible();
      await expect(detail(page).getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
      await host.getByRole('button', { name: layout === 'desktop' ? 'Close reminder' : 'Back to reminders', exact: true }).click();
      await expect(openFirst).toBeFocused();

      await search.fill('My unapplied search');
      await select.press('Enter');
      await expect(select).toHaveAttribute('aria-pressed', 'true');
      await list.getByRole('checkbox', { name: `Select reminder: ${firstText}`, exact: true }).check();
      await recent.press('Enter');
      await expect(recent).toBeFocused();
      const history = host.getByRole('list', { name: 'Recent history', exact: true });
      await expect(history).toContainText('Confirm the original order');
      await expect(history).toContainText('Rang');
      await expect(history).toContainText('Cancelled');
      await expect(list).toHaveCount(0);
      await waiting.press('Enter');
      await expect(search).toHaveValue('My unapplied search');
      await expect(select).toHaveAttribute('aria-pressed', 'false');
      await expect(list.getByRole('checkbox')).toHaveCount(0);
      expect(fixture.triageWrites).toEqual([]);
    } finally { fixture.dispose(); }
  });
}

const boot = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    let reminder: ReminderView = { reminder_id: 'rem-edit', text: 'Call the dentist',
      at: Date.parse('2030-11-03T06:30:12.345Z'), when: 'Sunday 3 November at 1:30 AM', time_zone: 'America/New_York', state: 'pending', delivered_at: null };
    const managed: ReminderView = { ...reminder, reminder_id: 'rem-clock', text: 'Annual boiler inspection', managed_by: 'clock' };
    let failRead = false, holdRead = false, hold = false;
    let releaseRead: (() => void) | undefined;
    let release: (() => void) | undefined;
    let next: 'success' | 'error' | 'delivered' = 'success';
    const writes: Array<{ reminder_id: string; text?: string; at?: number }> = [];
    Object.assign(window, { __reminderEdit: { writes,
      holdNextWrite() { hold = true; }, releaseWrite() { if (!release) throw new Error('No reminder write is waiting.'); const done = release; release = undefined; done(); },
      holdNextRead() { holdRead = true; }, releaseRead() { if (!releaseRead) throw new Error('No reminder read is waiting.'); const done = releaseRead; releaseRead = undefined; done(); },
      failNextRead() { failRead = true; }, nextOutcome(value: typeof next) { next = value; }, saved: () => structuredClone(reminder),
    }, __connectionsFixture: async (method: string, raw: unknown) => {
      if (method === 'reminder.list') {
        if (holdRead) { holdRead = false; await new Promise<void>(done => { releaseRead = done; }); }
        if (failRead) { failRead = false; return { error: { code: 'unavailable', message: 'The reminder refresh was interrupted.' } }; }
        const pending = [managed, ...(reminder.state === 'pending' ? [reminder] : [])];
        return { result: { reminders: structuredClone(pending), count: pending.length,
          delivered: reminder.state === 'pending' ? [] : [structuredClone(reminder)] } };
      }
      if (method === 'reminder.update') {
        const patch = structuredClone(raw) as { reminder_id: string; text?: string; at?: number };
        writes.push(patch);
        if (hold) { hold = false; await new Promise<void>(done => { release = done; }); }
        const outcome = next; next = 'success';
        if (outcome === 'error') return { error: { code: 'unavailable', message: 'The reminder save was interrupted.' } };
        if (outcome === 'delivered') {
          reminder = { ...reminder, state: 'delivered', delivered_at: Date.now() };
          return { result: { updated: false, reason: 'not_pending', reminder: structuredClone(reminder), message: 'Not changed: that reminder has already rung.' } };
        }
        reminder = { ...reminder, ...patch };
        return { result: { updated: true, reminder: structuredClone(reminder), message: 'Reminder changed.' } };
      }
      return undefined;
    } });
  });
  await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(row(page)).toContainText('Call the dentist');
};

test('time presets preview without writing and save the chosen repeated-hour instant', async ({ page }, testInfo) => {
  const now = Date.parse('2030-11-03T04:30:12.345Z');
  await page.clock.setFixedTime(new Date(now)); await page.setViewportSize({ width: 390, height: 844 }); await boot(page);
  await row(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
  const presets = row(page).getByRole('group', { name: 'Choose a reminder time' });
  await presets.getByRole('button', { name: 'In 15 minutes', exact: true }).press('Enter');
  await expect(field(page, 'at')).toHaveValue('2030-11-03T00:45');
  await presets.getByRole('button', { name: 'In 1 hour', exact: true }).press('Enter');
  await expect(field(page, 'at')).toHaveValue('2030-11-03T01:30');
  await expect(presets.getByRole('button', { name: 'In 1 hour', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(field(page, 'text')).toHaveValue('Call the dentist');
  const preview = row(page).locator('[data-reminder-time-preview]');
  await expect(preview).toContainText('GMT-4'); await expect(preview).toContainText('12.345');
  await expect(preview).toContainText('America/New_York');
  expect(await page.evaluate(() => window.__reminderEdit.writes)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('reminder-time-presets-phone.png'), fullPage: true });
  page.once('dialog', dialog => { void dialog.dismiss(); });
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(preview).toBeVisible(); await expect(field(page, 'text')).toHaveValue('Call the dentist');
  await field(page, 'text').fill('Call Dr Patel about the invoice');
  await row(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(row(page).getByRole('button', { name: 'Edit reminder', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__reminderEdit.writes)).toEqual([
    { reminder_id: 'rem-edit', text: 'Call Dr Patel about the invoice', at: now + 3_600_000 },
  ]);
  expect(await page.evaluate(() => window.__reminderEdit.saved().at)).toBe(now + 3_600_000);
});

test('tomorrow uses the reminder’s calendar date and a manual edit replaces the preset preview', async ({ page }) => {
  await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await installReminderWorkspaceFixture(page, true);
  const id = fixture.seed({ text: 'Call the pharmacy' });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`); await page.waitForFunction(() => window.__app?.ready === true);
    await openReminder(page.locator(`.reminders-row[data-reminder-id="${id}"]`));
    const item = detail(page);
    await item.getByRole('button', { name: 'Edit reminder', exact: true }).click();
    const at = item.locator('[data-recued-reminders-field="at"]'), preview = item.locator('[data-reminder-time-preview]');
    await item.getByRole('button', { name: 'Tomorrow at 9am', exact: true }).press('Enter');
    await expect(at).toHaveValue('2026-11-02T09:00'); await expect(preview).toContainText('GMT-5');
    expect(fixture.get(id)?.at).toBe(REMINDER_WORKSPACE_NOW + 3_600_000);
    await item.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(item.getByRole('button', { name: 'Edit reminder', exact: true })).toBeFocused();
    expect(fixture.get(id)?.at).toBe(Date.parse('2026-11-02T14:00:00Z'));
    await item.getByRole('button', { name: 'Edit reminder', exact: true }).click();
    await item.getByRole('button', { name: 'In 15 minutes', exact: true }).click();
    await at.fill('2026-11-02T10:05');
    await expect(preview).toContainText('10:05'); await expect(preview).toContainText('GMT-5');
    await expect(item.getByRole('button', { name: 'In 15 minutes', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await item.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(item.getByRole('button', { name: 'Edit reminder', exact: true })).toBeFocused();
    expect(fixture.get(id)?.at).toBe(Date.parse('2026-11-02T15:05:00Z'));
  } finally { fixture.dispose(); }
});

test('rescheduling out of a filtered page refills its loaded prefix and focuses a nearby reminder', async ({ page }) => {
  await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await installReminderWorkspaceFixture(page, true);
  const ids = Array.from({ length: 125 }, (_, index) => fixture.seed({ text: `Follow up ${String(index).padStart(3, '0')}`,
    at: REMINDER_WORKSPACE_NOW + 3_600_000 + index * 60_000 }));
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`); await page.waitForFunction(() => window.__app?.ready === true);
    const host = page.locator('[data-recued-reminders]'), items = host.getByRole('list', { name: 'Reminders still to ring' }).getByRole('listitem');
    const query = host.getByRole('searchbox', { name: 'Search reminders', exact: true });
    await query.fill('Follow up'); await host.getByRole('button', { name: 'Filters', exact: true }).click();
    await host.getByRole('combobox', { name: 'Dates', exact: true }).selectOption('today');
    await host.getByRole('button', { name: 'Apply filters', exact: true }).click(); await expect(items).toHaveCount(50);
    await host.getByRole('button', { name: 'Load more', exact: true }).press('Enter'); await expect(items).toHaveCount(100);
    const edited = host.locator(`.reminders-row[data-reminder-id="${ids[99]}"]`);
    await openReminder(edited);
    await detail(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
    await detail(page).getByRole('button', { name: 'Tomorrow at 9am', exact: true }).click();
    await host.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(edited).toHaveCount(0); await expect(items).toHaveCount(100);
    await expect(items.last()).toContainText('Follow up 100');
    const nearby = host.locator(`[data-recued-reminders-focus="row:${ids[98]}"]`);
    await expect(nearby).toBeFocused(); await expect(nearby).toBeInViewport();
    await expect(query).toHaveValue('Follow up'); await expect(host.getByRole('combobox', { name: 'Dates', exact: true })).toHaveValue('today');
    await expect(host).toContainText('Showing 100 of 124 matching reminders');
  } finally { fixture.dispose(); }
});

test('the desktop reminder pane keeps the latest row and returns focus when rescheduling it out of the filter', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
  const f = await installReminderWorkspaceFixture(page, true);
  const ids = Array.from({ length: 105 }, (_, index) => f.seed({
    text: `Follow up ${index}`, at: REMINDER_WORKSPACE_NOW + 3_600_000 + index * 60_000,
  }));
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const host = page.locator('[data-recued-reminders]');
    const items = host.getByRole('list', { name: 'Reminders still to ring' }).getByRole('listitem');
    const query = host.getByRole('searchbox', { name: 'Search reminders' });
    const dates = host.getByRole('combobox', { name: 'Dates' });
    await query.fill('Follow up');
    await host.getByRole('button', { name: 'Filters', exact: true }).click();
    await dates.selectOption('today');
    await host.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await expect(items).toHaveCount(50);
    await host.getByRole('button', { name: 'Load more', exact: true }).click();
    await expect(items).toHaveCount(100);

    const previous = host.getByRole('button', { name: 'Open reminder: Follow up 98', exact: true });
    const selected = host.getByRole('button', { name: 'Open reminder: Follow up 99', exact: true });
    const pane = host.getByRole('region', { name: 'Follow up 99', exact: true });
    f.holdNextDetailRead(ids[98]!);
    await previous.click();
    await expect.poll(f.detailReadPending).toBe(true);
    await selected.click();
    await expect(pane.getByRole('heading', { name: 'Follow up 99', exact: true })).toBeFocused();
    f.releaseDetailRead();
    await expect.poll(() => f.detailReplies.includes(ids[98]!)).toBe(true);
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(previous).not.toHaveAttribute('aria-current');

    await pane.getByRole('button', { name: 'Edit reminder', exact: true }).click();
    const save = pane.getByRole('button', { name: 'Save', exact: true });
    const discard = pane.getByRole('button', { name: 'Discard changes', exact: true });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(discard).toBeInViewport({ ratio: 1 });

    const preset = pane.getByRole('button', { name: 'Tomorrow at 9am', exact: true });
    await preset.press('Enter');
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(discard).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.__app.rpcCallCount('reminder.update'))).toBe(0);

    const message = host.locator('[data-recued-reminders-field="text"]');
    const time = host.locator('[data-recued-reminders-field="at"]');
    const wording = 'Follow up 99 when the office opens';
    await message.fill(wording);
    await message.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(4, 12));
    for (const viewport of [{ width: 390, height: 844 }, desktop]) {
      await page.setViewportSize(viewport);
      await expect(message).toBeFocused();
      await expect(message).toHaveValue(wording);
      await expect(time).toHaveValue('2026-11-02T09:00');
      expect(await message.evaluate(node => {
        const { selectionStart, selectionEnd } = node as HTMLTextAreaElement;
        return [selectionStart, selectionEnd];
      })).toEqual([4, 12]);
    }
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(discard).toBeInViewport({ ratio: 1 });
    await previous.click();
    await expect(pane.getByRole('status').filter({ hasText: 'Save or discard' })).toBeVisible();
    await expect(message).toBeFocused();
    expect(await page.evaluate(() => window.__app.rpcCallCount('reminder.update'))).toBe(0);
    await save.press('Enter');
    await expect(pane).toHaveCount(0);
    await expect(selected).toHaveCount(0);
    await expect(items).toHaveCount(100);
    await expect(items.last()).toContainText('Follow up 100');
    const nearby = host.locator(`[data-recued-reminders-focus="row:${ids[98]}"]`);
    await expect(nearby).toBeFocused();
    await expect(nearby).toBeInViewport();
    await expect(query).toHaveValue('Follow up');
    await expect(dates).toHaveValue('today');
    expect(f.get(ids[99]!)).toMatchObject({ at: Date.parse('2026-11-02T14:00:00Z'), text: wording });
    expect(await page.evaluate(() => window.__app.rpcCallCount('reminder.update'))).toBe(1);
  } finally { f.dispose(); }
});

test('changes only the wording, keeps the exact repeated-hour instant, and retains the confirmed edit after a failed refresh', async ({ page }) => {
  await boot(page);
  await row(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
  await expect(field(page, 'text')).toBeFocused();
  await expect(field(page, 'at')).toHaveValue('2030-11-03T01:30');
  await field(page, 'text').fill('Call Dr Patel about the invoice');
  await page.evaluate(() => { window.__reminderEdit.holdNextWrite(); window.__reminderEdit.holdNextRead(); window.__reminderEdit.failNextRead(); });
  await row(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(field(page, 'text')).toBeDisabled(); await expect(field(page, 'at')).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.__reminderEdit.writes.length)).toBe(1);
  expect(await page.evaluate(() => window.__reminderEdit.writes)).toEqual([{ reminder_id: 'rem-edit', text: 'Call Dr Patel about the invoice' }]);
  await page.evaluate(() => window.__reminderEdit.releaseWrite());
  await expect(row(page)).toContainText('Call Dr Patel about the invoice');
  await expect(row(page).getByRole('button', { name: 'Edit reminder', exact: true })).toBeFocused();
  await expect(page.locator('[data-recued-reminders-focus="notice"]')).toHaveText('Reminder changed.');
  await page.evaluate(() => window.__reminderEdit.releaseRead());
  await expect(page.getByRole('alert')).toContainText('refresh was interrupted');
  expect(await page.evaluate(() => window.__reminderEdit.saved().at)).toBe(savedAt);
});

test('keeps both fields on interruption, then reports a reminder that rang before retrying could save', async ({ page }) => {
  await boot(page);
  await row(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
  await field(page, 'text').fill('Ask about the invoice');
  await field(page, 'at').fill('2030-11-04T09:15');
  await page.evaluate(() => window.__reminderEdit.nextOutcome('error'));
  await row(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('save was interrupted');
  await expect(field(page, 'text')).toHaveValue('Ask about the invoice');
  await expect(field(page, 'at')).toHaveValue('2030-11-04T09:15');
  await expect(field(page, 'text')).toBeFocused();
  expect(await page.evaluate(() => window.__reminderEdit.writes[0])).toEqual({ reminder_id: 'rem-edit', text: 'Ask about the invoice', at: Date.parse('2030-11-04T14:15:00Z') });
  await page.evaluate(() => window.__reminderEdit.nextOutcome('delivered'));
  await row(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(page.locator('[data-recued-reminders-focus="notice"]')).toContainText('already rung');
  await expect(row(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Recent history', exact: true }).click();
  await expect(page.locator('.reminders-history .reminders-row[data-reminder-id="rem-edit"]')).toContainText('Rang');
  expect(await page.evaluate(() => window.__reminderEdit.saved().text)).toBe('Call the dentist');
});

test('offers schedule management for Yours reminders and lets a phone user discard unsaved wording', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  const clock = page.locator('.reminders-row[data-reminder-id="rem-clock"]');
  await expect(clock.getByRole('link', { name: 'Manage in Yours' })).toHaveAttribute('href', '#yours');
  await expect(clock.getByRole('button')).toHaveCount(0);
  await row(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
  await field(page, 'text').fill('');
  await row(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Enter what this reminder should say');
  await expect(field(page, 'text')).toBeFocused();
  expect(await page.evaluate(() => window.__reminderEdit.writes)).toEqual([]);
  await field(page, 'text').fill('Words to discard');
  await row(page).getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(row(page).getByRole('button', { name: 'Edit reminder', exact: true })).toBeFocused();
  await expect(row(page)).toContainText('Call the dentist');
  await expect(field(page, 'text')).toHaveCount(0);
});

test('browses reminders past 200 and searches the complete waiting list with date filters', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
  const fixture = await installReminderWorkspaceFixture(page);
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const host = page.locator('[data-recued-reminders]');
    const items = host.getByRole('list', { name: 'Reminders still to ring' }).getByRole('listitem');
    await expect(items).toHaveCount(50);
    for (const count of [100, 150, 200, 235]) {
      const previousCount = await items.count();
      // Assert keyboard focus recovery from an action that actually owns focus.
      // WebKit mouse activation need not focus a button.
      await host.getByRole('button', { name: 'Load more', exact: true }).press('Enter');
      await expect(items).toHaveCount(count);
      await expect(items.nth(previousCount)).toBeFocused();
      await expect(items.nth(previousCount)).toBeInViewport();
    }
    await expect(host.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
    const search = host.getByRole('searchbox', { name: 'Search reminders', exact: true });
    await search.fill('Meter check 220');
    await search.press('Enter');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('Meter check 220');
    await expect(items.first()).toContainText('Managed in Yours');
    await expect(items.first().getByRole('button', { name: 'Edit reminder', exact: true })).toHaveCount(0);
    await host.getByRole('button', { name: 'Filters', exact: true }).click();
    await host.getByRole('combobox', { name: 'Dates', exact: true }).selectOption('today');
    await host.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await expect(host).toContainText('No waiting reminders match these filters.');
    const todayRead = fixture.reads.at(-1)!.page!;
    expect(todayRead).toMatchObject({ query: 'Meter check 220',
      from: Date.parse('2026-11-01T04:00:00Z'), before: Date.parse('2026-11-02T05:00:00Z') });
    await host.getByRole('combobox', { name: 'Dates', exact: true }).selectOption('custom');
    await host.getByLabel('From', { exact: true }).fill('2026-11-10');
    await host.getByLabel('Through', { exact: true }).fill('2026-11-10');
    await host.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await expect(items).toHaveCount(1);
    await search.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('reminders-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await host.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(items).toHaveCount(50);
    fixture.holdNextQuery('Manual follow up');
    await search.fill('Manual follow up');
    await search.press('Enter');
    await expect.poll(() => fixture.readPending()).toBe(true);
    await search.fill('Meter check 220');
    await search.press('Enter');
    await expect(items).toHaveCount(1);
    fixture.releaseRead();
    await expect(items.first()).toContainText('Meter check 220');
    await search.fill('Manual follow up 0');
    await search.press('Enter');
    await expect(items).toHaveCount(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openReminder(items.first());
    await detail(page).getByRole('button', { name: 'Edit reminder', exact: true }).click();
    const text = detail(page).locator('[data-recued-reminders-field="text"]');
    await text.fill('Keep this pending draft');
    await host.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(text).toHaveValue('Keep this pending draft');
    await expect(host).toContainText('Save or discard your reminder changes');
    await host.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await host.getByRole('button', { name: 'Close reminder', exact: true }).click();
    await host.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(items).toHaveCount(50);
    await page.setViewportSize({ width: 390, height: 844 });
    await search.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('reminders-mobile.png') });
  } finally { fixture.dispose(); }
});

test('creates a reminder in Data, reconciles a lost reply and retains the result through a failed refresh', async ({ page }, testInfo) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await page.clock.setFixedTime(new Date(REMINDER_WORKSPACE_NOW));
  const fixture = await installReminderWorkspaceFixture(page, true);
  try {
    await page.goto(`${HARNESS_URL}?journey=verification#data/reminder`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const host = page.locator('[data-recued-reminders]');
    await host.getByRole('button', { name: 'New reminder', exact: true }).click();
    const form = host.locator('[data-reminder-create-form]');
    const message = form.getByRole('textbox', { name: 'Reminder', exact: true });
    const time = form.getByLabel('Date and time (America/New_York)', { exact: true });
    const setReminder = form.getByRole('button', { name: 'Set reminder', exact: true });
    const text = 'Collect the pharmacy order';
    const scheduled = '2026-11-01T23:00';
    await expect(message).toBeFocused();
    for (const control of [
      time,
      setReminder,
      form.getByRole('button', { name: 'Keep draft for later', exact: true }),
      form.getByRole('button', { name: 'Cancel', exact: true }),
    ]) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await message.fill(text);
    await time.fill('2026-10-31T12:00');
    await setReminder.click();
    await expect(form.getByRole('alert')).toHaveText('Choose a valid future date and time.');
    await expect(form.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(time).toBeFocused();
    expect(fixture.creates).toHaveLength(0);

    await time.fill(scheduled);
    await message.focus();
    await message.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(4, 12));
    for (const viewport of [phone, desktop]) {
      await page.setViewportSize(viewport);
      await expect(message).toBeFocused();
      await expect(message).toHaveValue(text);
      await expect(time).toHaveValue(scheduled);
      expect(await message.evaluate(node => {
        const { selectionStart, selectionEnd } = node as HTMLTextAreaElement;
        return [selectionStart, selectionEnd];
      })).toEqual([4, 12]);
      if (viewport === phone) {
        await page.screenshot({ path: testInfo.outputPath('reminder-create-mobile.png') });
      }
    }
    page.once('dialog', dialog => { void dialog.dismiss(); });
    await page.evaluate(() => window.__app.setHash('#chat'));
    await expect(form.getByRole('textbox', { name: 'Reminder', exact: true })).toHaveValue('Collect the pharmacy order');
    fixture.loseNextCreate();
    await form.getByRole('button', { name: 'Set reminder', exact: true }).press('Enter');
    await expect(form.getByRole('alert')).toBeVisible();
    const checkSave = form.getByRole('button', { name: 'Check save', exact: true });
    await expect(checkSave).toBeFocused();
    await expect(checkSave).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole('alert')).toBeInViewport({ ratio: 1 });
    expect(fixture.pendingCount()).toBe(1);
    fixture.failNextRead();
    fixture.holdNextCreate();
    await page.keyboard.press('Enter');
    await expect.poll(() => fixture.createPending()).toBe(true);
    const refresh = host.getByRole('button', { name: 'Refresh', exact: true });
    await refresh.focus();
    fixture.releaseCreate();
    await expect(form).toHaveCount(0);
    const notice = host.locator('[data-recued-reminders-focus="notice"]');
    await expect(notice).toContainText('quiet hours');
    await expect(refresh).toBeFocused();
    await expect(host.getByRole('alert')).toContainText('refresh was interrupted');
    const items = host.getByRole('list', { name: 'Reminders still to ring' }).getByRole('listitem');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('Collect the pharmacy order');
    expect(fixture.creates).toHaveLength(2);
    expect(fixture.creates[1]).toEqual(fixture.creates[0]);
    expect(fixture.creates[0]?.at).toBe(Date.parse('2026-11-02T04:00:00Z'));
    await page.setViewportSize(phone);
    await host.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(host.getByRole('alert')).toHaveCount(0);
    await expect(items).toHaveCount(1);
    await openReminder(items.first());
    await detail(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await detail(page).getByRole('button', { name: 'Cancel it', exact: true }).click();
    await expect(host).toContainText('Cancelled: it will not ring.');
    expect(fixture.pendingCount()).toBe(0);
    await host.getByRole('button', { name: 'Recent history', exact: true }).click();
    await expect(host.locator('.reminders-history')).toContainText('Collect the pharmacy order');
    await expect(host.locator('.reminders-history')).toContainText('Cancelled');
    await host.getByRole('button', { name: 'New reminder', exact: true }).click();
    await form.getByRole('textbox', { name: 'Reminder', exact: true }).fill('Already withdrawn reminder');
    await form.getByLabel('Date and time (America/New_York)', { exact: true }).fill('2026-11-02T23:00');
    fixture.loseNextCreate();
    fixture.holdNextCreate();
    await form.getByRole('button', { name: 'Set reminder', exact: true }).press('Enter');
    await expect.poll(() => fixture.createPending()).toBe(true);
    await refresh.focus();
    fixture.releaseCreate();
    await expect(form.getByRole('alert')).toBeVisible();
    await expect(refresh).toBeFocused();
    await fixture.cancelLatestCreated();
    fixture.failNextRead();
    await form.getByRole('button', { name: 'Check save', exact: true }).press('Enter');
    await expect(form).toHaveCount(0);
    await expect(notice).toContainText('Reminder history');
    await expect(notice).toContainText('not been scheduled again');
    await expect(notice).toBeFocused();
    await expect(host.locator('.reminders-history')).toContainText('Already withdrawn reminder');
    expect(fixture.pendingCount()).toBe(0);
  } finally { fixture.dispose(); }
});

declare global { interface Window { __reminderEdit: {
  writes: Array<{ reminder_id: string; text?: string; at?: number }>;
  holdNextWrite(): void; releaseWrite(): void; holdNextRead(): void; releaseRead(): void; failNextRead(): void;
  nextOutcome(outcome: 'success' | 'error' | 'delivered'): void; saved(): ReminderView;
} } }
