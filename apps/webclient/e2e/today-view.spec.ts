import { clickActionGlyph } from './helpers/action-glyph.js';
import { expect, test, type Page } from '@playwright/test';
import type { MailFollowUpPage, ReminderListResult, WorkEntity } from '@recued/contracts';

test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles', viewport: { width: 390, height: 844 } });
const base = '/full-app-harness.html?data=today';
const fixtureTime = '2026-09-08T12:00:00-07:00';
const boot = async (page: Page, extra = ''): Promise<void> => {
  await page.clock.install({ time: new Date(fixtureTime) });
  await page.goto(`${base}${extra}#data/today`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
};

test('Today merges all kinds, exposes source freshness, and renders within a mobile viewport', async ({ page }) => {
  await boot(page);
  // ⛔ D-290 — Today is its own route, so there is no tab to be selected. What
  // replaced the claim is the surface itself being the one on screen.
  await expect(page.locator('[data-today-view]')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Today', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-today-group="overdue"]')).toContainText('Send the proposal');
  const today = page.locator('[data-today-group="today"]');
  await expect(today).toContainText('Review the brief');
  await expect(today).toContainText('Deliver the draft to Maya');
  await expect(today).toContainText('Design review');
  await expect(today).toContainText('All day · In progress');
  await expect(today).toContainText('Out of date');
  await expect(today).toContainText('work-calendar');
  await expect(page.locator('[data-today-group="next"]')).toContainText('Prepare the demo');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('[data-today-view]').screenshot({ path: test.info().outputPath('recued-today-mobile.png') });
});

const installAttentionFixture = async (page: Page): Promise<void> => {
  const now = Date.parse(fixtureTime);
  const due = now - 60_000;
  const reminders: ReminderListResult = {
    reminders: [{ reminder_id: 'call-riley', text: 'Call Riley', at: due, when: 'Today at 11:59 AM',
      time_zone: 'America/Los_Angeles', state: 'pending', delivered_at: null }],
    count: 1, page: { state: 'pending', matched_count: 1, next_cursor: null },
  };
  const replyWatches: MailFollowUpPage = {
    watches: [{ id: 'mfw_20aeb0cc-a9dd-4a2a-8755-c4758f883124', revision: 1, subject: 'Budget review',
      state: 'draft_ready', check_at: due, created_at: due - 86_400_000, updated_at: now, checked_at: now,
      draft_id: 'mad_c162f42e-130c-46b3-b104-fe695c67c809',
      mail_ref: { slug: 'work', record_id: 'sent-1', source_id: 'source-1', received_at: due - 86_400_000, incarnation: 'mail-1' } }],
    next_cursor: null,
  };
  await page.addInitScript(({ reminders, replyWatches }) => {
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method === 'reminder.list') return { result: reminders };
      if (method === 'mail.follow_up.list') {
        if (document.documentElement.hasAttribute('data-hold-watch-refresh')) {
          await new Promise<void>(resolve => document.addEventListener('release-watch-refresh', () => resolve(), { once: true }));
        }
        return { result: replyWatches };
      }
    } });
  }, { reminders, replyWatches });
};

test('Today puts due reminders and ready drafts in view beside a populated desktop agenda', async ({ page }) => {
  await installAttentionFixture(page);
  const desktop = { width: 1120, height: 620 };
  await page.setViewportSize(desktop);
  await boot(page);

  const today = page.locator('[data-today-group="today"]');
  const upcoming = page.locator('[data-today-group="next"]');
  const watches = page.getByRole('region', { name: 'Reply watches' });
  const reminderPanel = page.getByRole('region', { name: 'One-off reminders' });
  const draft = watches.getByRole('link', { name: 'Open draft for Budget review' });
  await expect(today).toContainText('Review the brief');
  await expect(upcoming).toContainText('Prepare the demo');
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(reminderPanel.getByText('1 waiting · Your local day', { exact: true })).toBeVisible();
  await expect(reminderPanel.getByRole('link', { name: 'Call Riley' })).toBeInViewport({ ratio: 1 });
  const desktopToday = (await today.boundingBox())!;
  const desktopUpcoming = (await upcoming.boundingBox())!;
  const desktopWatches = (await watches.boundingBox())!;
  expect(desktopWatches.x).toBeGreaterThanOrEqual(Math.max(desktopToday.x + desktopToday.width, desktopUpcoming.x + desktopUpcoming.width));

  const timing = watches.getByText('Timing and actions', { exact: true });
  const check = watches.getByRole('link', { name: 'Check now: Budget review' });
  const refresh = watches.getByRole('button', { name: 'Refresh reply watches' });
  await expect(check).toBeHidden();
  await timing.press('Enter');
  await expect(check).toBeVisible();
  await expect(watches.getByText(/Last checked/)).toBeVisible();

  await page.evaluate(() => document.documentElement.setAttribute('data-hold-watch-refresh', ''));
  await refresh.press('Enter');
  await expect(watches).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toBeFocused();
  await expect(check).toBeVisible();
  // A slow refresh must respect where the owner has moved in the meantime.
  await draft.focus();
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-hold-watch-refresh');
    document.dispatchEvent(new Event('release-watch-refresh'));
  });
  await expect(watches).toHaveAttribute('aria-busy', 'false');
  await expect(draft).toBeFocused();
  await expect(check).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(draft).toBeFocused();
  const phoneToday = (await today.boundingBox())!;
  const phoneWatches = (await watches.boundingBox())!;
  const phoneReminders = (await reminderPanel.boundingBox())!;
  expect(phoneWatches.y).toBeGreaterThanOrEqual(phoneToday.y + phoneToday.height);
  expect((await upcoming.boundingBox())!.y).toBeGreaterThanOrEqual(phoneReminders.y + phoneReminders.height);
  const content = page.locator('[data-recued-webclient-content]');
  expect(await content.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(timing).toHaveCount(0);

  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await expect(draft).toBeFocused();
  await expect(timing).toBeVisible();
  await expect(check).toBeVisible();

  await timing.press('Enter');
  await expect(check).toBeHidden();
  await page.setViewportSize(phone);
  await expect(check).toBeVisible();
  await check.focus();
  await page.setViewportSize(desktop);
  await expect(timing).toBeVisible();
  await expect(check).toBeFocused();
});

const mutations = (page: Page): Promise<unknown[]> => page.evaluate(() =>
  JSON.parse(sessionStorage.getItem('recued-test-today-mutations') ?? '[]') as unknown[]);

const dueField = (page: Page) => page.getByLabel('New due date and time', { exact: true });

const showDueChoices = async (page: Page, title: string): Promise<void> => {
  const toggle = page.getByRole('button', { name: `Due date for ${title}`, exact: true });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
};

test('Phone Today makes attention reachable and Back restores the exact agenda position', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await installAttentionFixture(page);
  await boot(page, '&streams=1&close_day=1&settle_reads=1');

  const view = page.locator('[data-today-view]');
  const shortcuts = view.getByRole('complementary', { name: 'Attention shortcuts' });
  const draft = shortcuts.getByRole('link', { name: 'Review ready draft for Budget review' });
  const fullDraft = view.getByRole('link', { name: 'Open draft for Budget review' });
  const due = shortcuts.getByRole('button', { name: '1 reminder due' });
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(fullDraft).toHaveAttribute('href', (await draft.getAttribute('href'))!);
  await expect(due).toBeInViewport({ ratio: 1 });
  await due.press('Enter');
  const reminder = view.getByRole('link', { name: 'Call Riley' });
  await expect(reminder).toBeFocused();
  await expect(reminder).toBeInViewport({ ratio: 1 });

  const sphere = view.getByRole('combobox', { name: 'Today sphere' });
  const sources = view.locator('.today-sources');
  const item = view.locator('[data-today-group="overdue"]').getByRole('link', { name: 'Send the proposal', exact: true });
  const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(content => content.scrollTop);
  await sphere.selectOption('personal');
  await sources.locator('summary').press('Enter');
  await expect(sources).toHaveAttribute('open', '');
  await item.evaluate(link => link.scrollIntoView({ block: 'center' }));
  await item.focus();
  const savedScroll = await scroll();
  expect(savedScroll).toBeGreaterThan(0);
  await item.press('Enter');
  await expect(page).toHaveURL(/#data\/task\/late%2Ftask$/);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Send the proposal', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#data\/today$/);
  await expect(sphere).toHaveValue('personal');
  await expect(sources).toHaveAttribute('open', '');
  await expect(item).toBeFocused();
  expect(await scroll()).toBe(savedScroll);
  expect(await mutations(page)).toEqual([]);
});


test('Today refresh glyph reloads the agenda and attention panels without creating a mutation', async ({ page }) => {
  await boot(page);
  const reads = ['work_entity.list', 'reminder.list', 'mail.follow_up.list'];
  const before = await page.evaluate(methods => methods.map(method => window.__app.rpcCallCount(method)), reads);
  await clickActionGlyph(page, page.getByRole('button', { name: 'Refresh', exact: true }));
  for (const [index, method] of reads.entries()) {
    await expect.poll(() => page.evaluate(method => window.__app.rpcCallCount(method), method)).toBeGreaterThan(before[index]!);
  }
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  expect(await mutations(page)).toEqual([]);
});

const backgroundRefresh = async (page: Page): Promise<void> => {
  const before = await page.evaluate(() => window.__app.rpcCallCount('work_entity.list'));
  await page.evaluate(() => {
    document.documentElement.dataset.todayHideTask = 'task-tomorrow';
    window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'warehouse', collection: 'task', op: 'update', id: 'task-tomorrow', cursor: Date.now() + 10_000,
    } });
  });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBeGreaterThan(before);
  await expect(page.getByRole('link', { name: 'Prepare the demo', exact: true })).toHaveCount(0);
};

test('Today keeps Sources open and the phone setup link focused through refresh and resize', async ({ page }) => {
  const desktop = { width: 1120, height: 620 };
  const narrow = { width: 390, height: 844 };
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method !== 'yours.today') return undefined;
      return { result: {
        situations: { clusters: [], omitted: 0, ambiguous: [] }, occurrences: [],
        proposal_count: 0, newest_proposal: null, unmatched_replies: [],
        phone_ready: false, stream: true, close_day: true,
      } };
    } });
  });
  await page.setViewportSize(desktop);
  await boot(page);

  const view = page.locator('[data-today-view]');
  const details = view.locator('.today-sources');
  const sources = details.locator('summary');
  const sphere = view.getByRole('combobox', { name: 'Today sphere' });
  const phone = view.getByRole('link', { name: 'Connect a phone channel' });
  const reminders = view.getByRole('region', { name: 'One-off reminders' });
  const stream = view.getByRole('button', { name: 'Daily stream', exact: true });
  const closeDay = view.getByRole('button', { name: 'Close the day', exact: true });
  await expect(stream).toBeVisible();
  await expect(closeDay).toBeVisible();
  await expect(reminders.getByRole('link', { name: 'Connect a phone channel' })).toBeVisible();

  await sources.press('Enter');
  await expect(details).toHaveAttribute('open', '');
  await expect(details.getByText('work-calendar · Calendar event', { exact: true })).toBeVisible();
  for (const viewport of [narrow, desktop]) {
    await page.setViewportSize(viewport);
    await expect(sources).toBeFocused();
    await expect(details).toHaveAttribute('open', '');
  }
  await backgroundRefresh(page);
  await expect(sources).toBeFocused();
  await expect(details).toHaveAttribute('open', '');

  await sphere.selectOption('professional');
  for (const control of [sphere, phone, stream, closeDay]) {
    await control.focus();
    await backgroundRefresh(page);
    await expect(view).toHaveAttribute('aria-busy', 'false');
    await expect(control).toBeFocused();
    await expect(details).toHaveAttribute('open', '');
  }
  await expect(sphere).toHaveValue('professional');
  await expect(phone).toHaveAttribute('href', '#connections');
  await phone.focus();
  await page.setViewportSize(narrow);
  await expect(reminders.getByRole('link', { name: 'Connect a phone channel' })).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(reminders.getByRole('link', { name: 'Connect a phone channel' })).toBeFocused();
  await expect(details).toHaveAttribute('open', '');
  expect(await mutations(page)).toEqual([]);
});

test('Today leads with upcoming work after the read settles and restores priority when work is due', async ({ page }) => {
  const now = Date.parse(fixtureTime);
  const task: WorkEntity = {
    _kind: 'task', id: 'upcoming-agenda', title: 'Draft the workshop agenda', source_id: 'recued.task',
    due_at: now + 86_400_000, done: false, blocks_task_ids: [], sync_state: 'live', conflict_policy: 'source_wins',
    last_seen_at: now, created_at: now, updated_at: now,
  };
  const desktop = { width: 1280, height: 620 };
  await page.addInitScript(task => sessionStorage.setItem('recued-test-today-entities', JSON.stringify([task])), task);
  await page.clock.setFixedTime(new Date(now));
  await page.setViewportSize(desktop);
  await page.goto(`${base}&today_failure=1&hold_rpc=collection.list#today`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const view = page.locator('[data-today-view]');
  const upcoming = view.locator('[data-today-group="next"]');
  const overdue = view.locator('[data-today-group="overdue"]');
  const today = view.locator('[data-today-group="today"]');
  const summary = upcoming.getByText('No overdue or due-today agenda items in the available results.', { exact: true });
  const title = view.getByRole('link', { name: task.title, exact: true });
  const finishRead = async (count: number) => {
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('collection.list'))).toBe(count);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.list'))).toBe(1);
    await expect(view).toHaveAttribute('aria-busy', 'false');
  };

  await expect(upcoming.getByRole('link', { name: task.title, exact: true })).toBeVisible();
  await expect(view).toHaveAttribute('aria-busy', 'true');
  await expect(summary).toBeHidden();
  await finishRead(1);
  const sources = view.locator('.today-sources > summary');
  await expect(sources).toContainText(/issues?|Check status/);
  await sources.press('Enter');
  await expect(view.getByText(/Results below may be incomplete/)).toBeVisible();
  await sources.press('Enter');
  await expect(summary).toBeVisible();
  await expect(overdue).toBeHidden();
  await expect(today).toBeHidden();

  await title.focus();
  await page.setViewportSize({ width: 390, height: 620 });
  await expect(summary).toBeVisible();
  await expect(overdue).toBeHidden();
  await expect(today).toBeHidden();
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(title).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(summary).toBeVisible();
  await expect(title).toBeFocused();

  await page.evaluate(task => {
    const now = Date.now();
    sessionStorage.setItem('recued-test-today-entities', JSON.stringify([{ ...task, due_at: now + 3_600_000 }]));
    window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'warehouse', collection: 'task', op: 'update', id: task.id, cursor: now + 10_000,
    } });
  }, task);
  await finishRead(2);
  await expect(today.getByRole('link', { name: task.title, exact: true })).toBeFocused();
  await expect(upcoming.getByRole('link', { name: task.title, exact: true })).toHaveCount(0);
  await expect(summary).toBeHidden();
  expect(await mutations(page)).toEqual([]);
});

test('Desktop agenda actions preserve tab order and the due date draft through refresh and resize', async ({ page, browserName }) => {
  const desktop = { width: 1120, height: 620 };
  const narrow = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await boot(page);
  const view = page.locator('[data-today-view]');
  const row = view.locator('[data-today-item="task:late/task"]');
  const title = row.getByRole('link', { name: 'Send the proposal', exact: true });
  const dueDate = row.getByRole('button', { name: 'Due date for Send the proposal', exact: true });
  const reschedule = row.getByRole('button', { name: 'Reschedule Send the proposal', exact: true });
  const dueToday = row.getByRole('button', { name: 'Due today: Send the proposal', exact: true });
  const refresh = async () => {
    const before = await page.evaluate(() => window.__app.rpcCallCount('work_entity.list'));
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-today-view] > header .today-refresh')?.click());
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBeGreaterThan(before);
    await expect(view).toHaveAttribute('aria-busy', 'false');
  };

  const upcoming = view.getByRole('button', { name: 'Due date for Prepare the demo', exact: true });
  await expect(view.getByRole('button', { name: 'Due date for Review the brief', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await upcoming.focus();
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(view.getByRole('button', { name: 'Refresh reply watches', exact: true })).toBeFocused();
  await expect(title).toHaveAttribute('href', '#data/task/late%2Ftask');
  await expect(row.getByRole('button', { name: 'Complete Send the proposal' })).toBeVisible();
  await expect(dueDate).toHaveAttribute('aria-expanded', 'false');
  await expect(reschedule).toBeHidden();
  await dueDate.press('Enter');
  await expect(dueDate).toHaveAttribute('aria-expanded', 'true');
  await reschedule.focus();
  await refresh();
  await expect(reschedule).toBeFocused();
  await expect(dueDate).toHaveAttribute('aria-expanded', 'true');

  await dueDate.focus();
  await page.setViewportSize(narrow);
  await expect(dueDate).toBeFocused();
  await expect(dueToday).toBeVisible();
  await title.focus();
  await page.setViewportSize(desktop);
  await expect(title).toBeFocused();
  await expect(dueDate).toHaveAttribute('aria-expanded', 'true');

  await dueDate.press('Enter');
  await expect(reschedule).toBeHidden();
  await page.setViewportSize(narrow);
  await expect(dueDate).toHaveAttribute('aria-expanded', 'false');
  await dueDate.press('Enter');
  await reschedule.focus();
  await page.setViewportSize(desktop);
  await expect(reschedule).toBeFocused();
  await expect(dueDate).toHaveAttribute('aria-expanded', 'true');

  await reschedule.press('Enter');
  const due = dueField(page);
  await expect(due).toBeFocused();
  await due.fill('2026-09-12T09:30');
  const original = await due.elementHandle();
  await refresh();
  for (const viewport of [narrow, desktop]) {
    await page.setViewportSize(viewport);
    await expect(due).toHaveValue('2026-09-12T09:30');
    await expect(due).toBeFocused();
  }
  expect(await original!.evaluate(input => input.isConnected && document.activeElement === input)).toBe(true);
  await expect(dueDate).toHaveAttribute('aria-expanded', 'true');
  expect(await mutations(page)).toEqual([]);

  await due.press('Enter');
  await expect(view.locator('[data-today-task-notice]')).toHaveText('Rescheduled “Send the proposal”.');
  await expect(view.locator('[data-today-group="next"]').getByRole('link', { name: 'Send the proposal', exact: true })).toBeVisible();
  expect(await mutations(page)).toEqual([{ method: 'work_entity.upsert', args: {
    kind: 'task', id: 'late/task', due_at: Date.parse('2026-09-12T09:30:00-07:00'),
  } }]);
});

test('rescheduling keeps its input through a late first-load result', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
  await page.goto(`${base}&hold_rpc=collection.list#today`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await showDueChoices(page, 'Review the brief');
  await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
  const due = dueField(page); await due.fill('2026-09-10T09:30');
  const original = await due.elementHandle();
  // Timed events and all-day events are read sequentially. Release each real
  // request after it starts so both late results can finish the first load.
  for (const count of [1, 2]) {
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('collection.list'))).toBe(count);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.list'))).toBe(1);
  }
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  expect(await original!.evaluate(input => input.isConnected && document.activeElement === input)).toBe(true);
  await expect(due).toHaveValue('2026-09-10T09:30');
  await expect(page.getByRole('link', { name: 'Design review', exact: true })).toBeVisible();
  await due.press('Escape'); await expect(page.locator('[data-today-task-editor]')).toHaveCount(0);
  expect(await mutations(page)).toEqual([]);
});

test('rescheduling retains its field through resize and refresh without reclaiming focus from Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page);
  await showDueChoices(page, 'Review the brief');
  await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
  const due = dueField(page); await due.fill('2026-09-10T09:30');
  const original = await due.elementHandle();
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 620 }]) {
    await page.setViewportSize(viewport);
    expect(await original!.evaluate(input => input.isConnected && document.activeElement === input)).toBe(true);
    await expect(due).toHaveValue('2026-09-10T09:30');
  }
  const cancel = page.locator('[data-today-task-editor]').getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus(); await backgroundRefresh(page);
  expect(await original!.evaluate(input => input.isConnected)).toBe(true);
  await expect(cancel).toBeFocused(); await expect(due).toHaveValue('2026-09-10T09:30');
  await page.keyboard.press('Enter'); await expect(page.locator('[data-today-task-editor]')).toHaveCount(0);
  expect(await mutations(page)).toEqual([]);
});

test.describe('native segmented rescheduling', () => {
  // Chromium exposes independently editable date/time segments. WebKit's native
  // picker has different keyboard controls; the shared input lifecycle above
  // and the existing Save/Cancel workflows run in both engines.
  test.skip(({ browserName }) => browserName !== 'chromium', 'Exercises Chromium native date/time segments.');

  type Segment = 'month' | 'day' | 'year' | 'hour' | 'minute';
  /** `2026-09-10T09:30` with one segment stepped up by one. */
  const STEPPED: Record<Segment, string> = {
    month: '2026-10-10T09:30', day: '2026-09-11T09:30', year: '2027-09-10T09:30',
    hour: '2026-09-10T10:30', minute: '2026-09-10T09:31',
  };
  // Chromium orders a native field's segments as the operating system's region does, whatever
  // the page's locale (en-US here): month first on an en_US Mac, day first on an en_MO one, such
  // as the M1 Max the sweep runs these on. So a segment is found by stepping each in turn and
  // seeing which one moved, never by where it sits.
  /** Clears one segment of the field, leaving the caret on it. `at`: how many segments come
   *  before it. */
  const partial = async (page: Page, segment: Segment) => {
    const due = dueField(page); await due.fill('2026-09-10T09:30'); await due.focus();
    for (let index = 0; index < 8; index++) await page.keyboard.press('ArrowLeft');
    let at = 0;
    for (; ; at++) {
      expect(at, `no segment of the field is its ${segment}`).toBeLessThan(6);
      await page.keyboard.press('ArrowUp'); const stepped = await due.inputValue(); await page.keyboard.press('ArrowDown');
      if (stepped === STEPPED[segment]) break;
      await page.keyboard.press('ArrowRight');
    }
    await expect(due).toHaveValue('2026-09-10T09:30');
    await page.keyboard.press('Backspace');
    expect(await due.evaluate(input => (input as HTMLInputElement).validity.badInput)).toBe(true);
    return { due, at };
  };
  const tick = async (page: Page, expected = '12:01 PM') => {
    await page.evaluate(() => {
      const heartbeat = () => window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
      heartbeat(); setInterval(heartbeat, 10_000);
    });
    await page.clock.runFor(60_001);
    await expect(page.locator('.today-updated')).toContainText(expected);
  };

  for (const [segment, text, expected] of [
    ['month', '10', '2026-10-10T09:30'],
    ['day', '11', '2026-09-11T09:30'],
    ['year', '2027', '2027-09-10T09:30'],
    ['hour', '10', '2026-09-10T10:30'],
    ['minute', '45', '2026-09-10T09:45'],
  ] as const) {
    for (const refresh of ['minute', 'broadcast'] as const) {
      for (const width of [390, 1280]) {
        test(`${segment} survives a ${refresh} refresh at ${width}px`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 }); await boot(page);
          await showDueChoices(page, 'Review the brief');
          await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
          const { due } = await partial(page, segment); const original = await due.elementHandle();
          if (refresh === 'minute') await tick(page); else await backgroundRefresh(page);
          expect(await original!.evaluate(input => input.isConnected && document.activeElement === input)).toBe(true);
          expect(await due.evaluate(input => (input as HTMLInputElement).validity.badInput)).toBe(true);
          await page.keyboard.type(text); await expect(due).toHaveValue(expected);
          expect(await mutations(page)).toEqual([]);
          await due.press('Enter');
          await expect(page.locator('[data-today-task-notice]')).toHaveText('Rescheduled “Review the brief”.');
          expect(await mutations(page)).toEqual([{ method: 'work_entity.upsert', args: {
            kind: 'task', id: 'task-today', due_at: Date.parse(`${expected}:00-07:00`),
          } }]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        });
      }
    }
  }

  test('partial edits survive a day boundary while surrounding tasks change groups', async ({ page }) => {
    await boot(page);
    await showDueChoices(page, 'Review the brief');
    await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
    const { due } = await partial(page, 'day');
    await page.clock.setSystemTime(new Date('2026-09-09T00:00:00-07:00')); await tick(page, 'AM');
    await expect(page.locator('[data-today-group="overdue"]')).toContainText('Review the brief');
    await expect(page.locator('[data-today-group="today"]')).toContainText('Prepare the demo');
    await page.keyboard.type('11'); await expect(due).toHaveValue('2026-09-11T09:30');
    await due.press('Escape'); await expect(page.locator('[data-today-task-editor]')).toHaveCount(0);
    expect(await mutations(page)).toEqual([]);
  });

  test('an invalid Save retains partial segments for correction and a single confirmed write', async ({ page }) => {
    await boot(page);
    await showDueChoices(page, 'Review the brief');
    await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
    const { due, at } = await partial(page, 'month'); await backgroundRefresh(page);
    await clickActionGlyph(page, page.getByRole('button', { name: 'Save due date', exact: true }));
    await expect(page.locator('[data-today-task-error]')).toContainText('Pick a valid due date');
    await expect(due).toBeFocused();
    expect(await due.evaluate(input => (input as HTMLInputElement).validity.badInput)).toBe(true);
    expect(await mutations(page)).toEqual([]);
    // Focus came back to the field, not to the cleared month: Chromium puts the caret on the first
    // segment, which is the month only where the region writes the month first. Go to it, as its
    // owner would.
    for (let index = 0; index < 8; index++) await page.keyboard.press('ArrowLeft');
    for (let index = 0; index < at; index++) await page.keyboard.press('ArrowRight');
    await page.keyboard.type('10'); await expect(due).toHaveValue('2026-10-10T09:30');
    await due.press('Enter'); await expect(page.locator('[data-today-task-notice]')).toContainText('Rescheduled');
    expect(await mutations(page)).toHaveLength(1);
  });

  test('a removed task keeps its partial editor explicit until Cancel applies the latest view', async ({ page }) => {
    await boot(page, '&hold_rpc=work_entity.get');
    await showDueChoices(page, 'Review the brief');
    await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
    const { due } = await partial(page, 'month');
    await page.evaluate(() => {
      document.documentElement.dataset.todayHideTask = 'task-today';
      document.querySelector<HTMLButtonElement>('.today-refresh')!.click();
    });
    await expect(page.locator('.today-updated')).toContainText('Finish or cancel rescheduling to show the latest results.');
    await expect(due).toBeFocused(); await page.keyboard.type('10'); await expect(due).toHaveValue('2026-10-10T09:30');
    await due.press('Enter');
    await expect(page.locator('[data-today-task-editor]')).toHaveAttribute('aria-busy', 'true');
    await expect(due).toBeDisabled();
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.get'))).toBe(1);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('work_entity.get'))).toBe(1);
    await expect(page.locator('[data-today-task-error]')).toContainText('This task cannot be changed here now');
    await expect(page.locator('[data-today-task-editor]')).toHaveAttribute('aria-busy', 'false');
    await expect(due).toBeEnabled();
    await expect(due).toHaveValue('2026-10-10T09:30'); expect(await mutations(page)).toEqual([]);
    await page.locator('[data-today-task-editor]').getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('[data-today-task-editor]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toHaveCount(0);
    await expect(page.locator('.today-updated')).toContainText('Checked');
  });
});

for (const [button, method, outcome] of [
  ['Mark fulfilled Deliver the draft to Maya', 'work_entity.commitment.fulfill', 'Done'],
  ['Cancel commitment Deliver the draft to Maya', 'work_entity.commitment.cancel', 'Cancelled'],
] as const) {
  test(`D-325: ${outcome} closes the original commitment in Today and survives reopening`, async ({ page }) => {
    await boot(page);
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.locator('[data-today-task-notice]')).toHaveText(`${outcome} “Deliver the draft to Maya”. Undo`);
    await expect(page.locator('[data-today-task-notice]')).toBeFocused();
    await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toHaveCount(0);
    // D-343 §10.64 — a wrong press is undone beside the notice, and the list has it again.
    await page.locator('[data-today-task-notice]').getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('[data-today-task-notice]')).toHaveText('“Deliver the draft to Maya” is open again.');
    await expect(page.locator('[data-today-task-notice]')).toBeFocused();
    await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toBeVisible();
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toHaveCount(0);
    expect(await mutations(page)).toEqual([method, 'work_entity.commitment.reopen', method].map(call => ({ method: call, args: { id: 'promise' } })));
    await page.reload();
    await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toHaveCount(0);
  });
}

test('D-325: a failed close leaves the commitment open and retryable', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.documentElement.dataset.todayWriteFailure = '1'; });
  await page.getByRole('button', { name: 'Mark fulfilled Deliver the draft to Maya', exact: true }).click();
  await expect(page.locator('[data-today-task-error]')).toContainText('Commitment close failed');
  await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toBeVisible();
  await page.evaluate(() => { delete document.documentElement.dataset.todayWriteFailure; });
  await page.getByRole('button', { name: 'Mark fulfilled Deliver the draft to Maya', exact: true }).click();
  await expect(page.locator('[data-today-task-notice]')).toHaveText('Done “Deliver the draft to Maya”. Undo');
});

for (const [button, method, state] of [
  ['Mark fulfilled', 'work_entity.commitment.fulfill', 'fulfilled'],
  ['Cancel commitment', 'work_entity.commitment.cancel', 'cancelled'],
] as const) {
  test(`D-325: the commitment dialog closes as ${state}, with no dead lifecycle field`, async ({ page }) => {
    await boot(page);
    await page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true }).click();
    const dialog = page.locator('.work-entity-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Lifecycle state', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Mark fulfilled', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel commitment', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: button, exact: true }).click();
    await expect(dialog.locator('[data-commitment-status]')).toHaveText(state === 'fulfilled' ? 'Fulfilled' : 'Cancelled');
    expect(await mutations(page)).toEqual([{ method, args: { id: 'promise' } }]);
    await dialog.locator('.work-entity-dialog-close').click();
    await page.evaluate(() => { location.hash = '#today'; });
    await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toHaveCount(0);
  });
}

test('completes the original task in Today and keeps the confirmed result through refresh and reopening', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Complete Send the proposal', exact: true }).click();
  await expect(page.locator('[data-today-task-notice]')).toHaveText('Completed “Send the proposal”.');
  await expect(page.locator('[data-today-task-notice]')).toBeFocused();
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/#data\/today$/);
  expect(await mutations(page)).toEqual([{ method: 'work_entity.task.mark_done', args: { id: 'late/task', done: true } }]);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Design review', exact: true })).toBeVisible();
});

test('reschedules only the task due date, keeping its draft and focus through background refresh', async ({ page }) => {
  await boot(page);
  await showDueChoices(page, 'Send the proposal');
  await page.getByRole('button', { name: 'Reschedule Send the proposal', exact: true }).click();
  const due = page.getByLabel('New due date and time', { exact: true });
  await expect(due).toBeFocused();
  await due.fill('2026-09-10T09:30');
  // A programmatic refresh does not take the keyboard owner's focus.
  await page.evaluate(() => document.querySelector<HTMLButtonElement>('.today-refresh')?.click());
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  await expect(due).toHaveValue('2026-09-10T09:30');
  await expect(due).toBeFocused();
  // ⚠ COVERAGE DROPPED HERE, DELIBERATELY. These two lines used to re-select
  // the Today tab and the Data lens — both no-ops — to pin that navigating to
  // where you already are does not discard the draft. D-290 made Today a route,
  // so neither control exists and the property has nothing to act on. The
  // draft-through-refresh claim above is unaffected.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Save due date', exact: true }).click();
  await expect(page.locator('[data-today-task-notice]')).toHaveText('Rescheduled “Send the proposal”.');
  await expect(page.locator('[data-today-task-notice]')).toBeFocused();
  await expect(page.locator('[data-today-group="next"]')).toContainText('Send the proposal');
  await expect(page.locator('[data-today-group="overdue"]')).not.toContainText('Send the proposal');
  expect(await mutations(page)).toEqual([{ method: 'work_entity.upsert', args: {
    kind: 'task', id: 'late/task', due_at: Date.parse('2026-09-10T09:30:00-07:00'),
  } }]);
});

test('rescheduling a task below the fold reveals its editor and Cancel returns to the task', async ({ page }) => {
  await boot(page);
  await showDueChoices(page, 'Prepare the demo');
  const reschedule = page.getByRole('button', { name: 'Reschedule Prepare the demo', exact: true });
  await reschedule.scrollIntoViewIfNeeded();
  await reschedule.click();
  const due = page.getByLabel('New due date and time', { exact: true });
  await expect(due).toBeFocused();
  await expect(due).toBeInViewport();
  const row = page.locator('[data-today-item]').filter({ has: page.getByRole('link', { name: 'Prepare the demo', exact: true }) });
  await expect(row.locator('[data-today-task-editor]')).toBeVisible();
  await expect(due).toHaveAccessibleDescription('Changes this task’s due date. Times use your device’s time zone.');
  await row.screenshot({ path: test.info().outputPath('recued-today-inline-editor.png') });
  await page.locator('[data-today-task-editor]').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reschedule).toBeFocused();
  await expect(reschedule).toBeInViewport();
  expect(await mutations(page)).toEqual([]);
});

test('keeps a reschedule draft when another task action is attempted and supports Escape', async ({ page }) => {
  await boot(page);
  await showDueChoices(page, 'Review the brief');
  const original = page.getByRole('button', { name: 'Reschedule Review the brief', exact: true });
  await original.click();
  const due = page.getByLabel('New due date and time', { exact: true });
  await due.fill('2026-09-12T14:15');
  const other = page.getByRole('button', { name: 'Complete Send the proposal', exact: true });
  await expect(other).toBeDisabled();
  await other.evaluate(button => (button as HTMLButtonElement).click());
  await expect(due).toHaveValue('2026-09-12T14:15');
  await expect(due).toBeFocused();
  expect(await mutations(page)).toEqual([]);
  await due.press('Escape');
  await expect(page.locator('[data-today-task-editor]')).toHaveCount(0);
  await expect(original).toBeFocused();
});

test('offers a direct retry for a failed task completion', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.documentElement.dataset.todayWriteFailure = '1'; });
  await page.getByRole('button', { name: 'Complete Send the proposal', exact: true }).click();
  await expect(page.locator('[data-today-task-error]')).toBeFocused();
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toBeVisible();
  await page.evaluate(() => { delete document.documentElement.dataset.todayWriteFailure; });
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('[data-today-task-notice]')).toContainText('Completed');
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  expect(await mutations(page)).toHaveLength(2);
});

test('invalid dates and failed writes preserve the reschedule draft for correction and retry', async ({ page }) => {
  await boot(page);
  await showDueChoices(page, 'Review the brief');
  await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
  const due = page.getByLabel('New due date and time', { exact: true });
  await due.fill('');
  await page.getByRole('button', { name: 'Save due date', exact: true }).click();
  await expect(page.locator('[data-today-task-error]')).toContainText('Pick a valid due date');
  expect(await mutations(page)).toEqual([]);
  await due.fill('2026-09-09T10:00');
  await page.evaluate(() => { document.documentElement.dataset.todayWriteFailure = '1'; });
  await due.press('Enter');
  await expect(page.locator('[data-today-task-error]')).toContainText('Task source rejected the change');
  await expect(page.locator('[data-today-task-error]')).toBeFocused();
  await expect(due).toHaveValue('2026-09-09T10:00');
  await expect(page.locator('[data-today-group="today"]')).toContainText('Review the brief');
  await page.evaluate(() => { delete document.documentElement.dataset.todayWriteFailure; });
  await page.getByRole('button', { name: 'Save due date', exact: true }).click();
  await expect(page.locator('[data-today-task-notice]')).toHaveText('Rescheduled “Review the brief”.');
  await expect(page.locator('[data-today-group="next"]')).toContainText('Review the brief');
  expect(await mutations(page)).toHaveLength(2);
});

test('does not claim rescheduling succeeded when the source kept its previous due date', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.documentElement.dataset.todayVendorWon = '1'; });
  await showDueChoices(page, 'Review the brief');
  await page.getByRole('button', { name: 'Reschedule Review the brief', exact: true }).click();
  const due = page.getByLabel('New due date and time', { exact: true });
  await due.fill('2026-09-11T10:00');
  await page.getByRole('button', { name: 'Save due date', exact: true }).click();
  await expect(page.locator('[data-today-task-error]')).toContainText('The server did not confirm the change');
  await expect(page.locator('[data-today-task-notice]')).toHaveCount(0);
  await expect(due).toHaveValue('2026-09-11T10:00');
  await expect(page.locator('[data-today-group="today"]')).toContainText('Review the brief');
});

test('keeps a pending completion explicit when the locally changed row disappears on refresh', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { document.documentElement.dataset.todayAwaitingVerify = '1'; });
  await page.getByRole('button', { name: 'Complete Send the proposal', exact: true }).click();
  await expect(page.locator('[data-today-task-error]')).toContainText('the source has not confirmed it yet');
  await expect(page.locator('[data-today-task-notice]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-today-task-editor]')).toBeVisible();
  await expect(page.locator('[data-today-task-error]')).toContainText('the source has not confirmed it yet');
  expect(await mutations(page)).toHaveLength(1);
});

for (const unavailable of ['today_readonly', 'today_source_failure']) {
  test(`hides task actions when the source cannot confirm writes (${unavailable})`, async ({ page }) => {
    await boot(page, `&${unavailable}=1`);
    await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toBeVisible();
    await expect(page.locator('.today-task-actions')).toHaveCount(0);
    expect(await mutations(page)).toEqual([]);
  });
}

for (const changed of ['readonly', 'deleted'] as const) {
  test(`rechecks a task that became ${changed} after the Today read`, async ({ page }) => {
    await boot(page);
    await page.evaluate((posture) => {
      if (posture === 'readonly') document.documentElement.dataset.todayReadonly = '1';
      else document.documentElement.dataset.todayHideTask = 'late/task';
    }, changed);
    await page.getByRole('button', { name: 'Complete Send the proposal', exact: true }).click();
    await expect(page.locator('[data-today-task-error]')).toContainText('This task cannot be changed here now');
    expect(await mutations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Complete Send the proposal', exact: true })).toBeFocused();
  });
}

test('guards duplicate writes and confirms completion while an unrelated calendar read is still pending', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
  await page.goto(`${base}&hold_rpc=collection.list&hold_rpc=work_entity.task.mark_done#data/today`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const complete = page.getByRole('button', { name: 'Complete Send the proposal', exact: true });
  await complete.click();
  await expect(page.locator('[data-today-task-editor]')).toHaveAttribute('aria-busy', 'true');
  await expect(complete).toHaveAttribute('aria-disabled', 'true');
  await complete.evaluate(button => (button as HTMLButtonElement).click());
  // ⚠ COVERAGE DROPPED HERE, DELIBERATELY — and it is NOT the same property
  // moved elsewhere. Pre-D-290 the Data route DISABLED ITS OWN TAB STRIP while
  // a Today write was in flight (`renderTabs(..., todayTaskEdit?.busy)`), and
  // this asserted that. Today is a route now: it has no tab strip, and the
  // shell does NOT disable drawer seats — it reads `hasInFlightWork()` into a
  // `workState` and offers a return affordance instead. Driving a seat here
  // would assert something the shell never promises. The shell's own machinery
  // is covered by `server-switcher.test.ts` and
  // `shell/__tests__/address-change-convergence.test.ts`; what is genuinely
  // uncovered now is the END-TO-END claim that an owner cannot walk away from
  // an in-flight Today write and lose it.
  expect(await mutations(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('work_entity.task.mark_done'))).toBe(1);
  await expect(page.locator('[data-today-task-notice]')).toHaveText('Completed “Send the proposal”.');
  await expect(page.getByRole('link', { name: 'Send the proposal', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toBeVisible();
  await expect(page.locator('[data-today-view]')).toContainText('Still reading your sources');
  expect(await mutations(page)).toHaveLength(1);
});

test('original task, commitment, and source-qualified calendar details return to Today with browser Back', async ({ page }) => {
  await boot(page);
  for (const [title, hash] of [
    ['Send the proposal', '#data/task/late%2Ftask'],
    ['Deliver the draft to Maya', '#data/commitment/promise'],
    ['Design review', '#data/calendar/record/work-calendar/cal%3Aevent%2Fone'],
  ] as const) {
    const link = page.locator('[data-today-view]').getByRole('link', { name: title, exact: true });
    await expect(link).toHaveAttribute('href', hash);
    await link.click();
    await expect(page).toHaveURL(new RegExp(hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    if (title === 'Design review') await expect(page.locator('[data-recued-collection-detail-heading]')).toContainText(title);
    else await expect(page.getByRole('dialog')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#data\/today$/);
    await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
    await expect(link).toBeFocused();
  }
});

test('Refresh and the minute clock advance deadlines without losing keyboard focus', async ({ page }) => {
  await boot(page);
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click();
  await expect(refresh).toHaveAttribute('aria-disabled', 'false');
  await expect(refresh).toBeFocused();
  const link = page.getByRole('link', { name: 'Review the brief', exact: true });
  await link.focus();
  await page.clock.setSystemTime(new Date('2026-09-09T00:01:00-07:00'));
  await page.evaluate(() => {
    const heartbeat = (): void => window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
    heartbeat();
    setInterval(heartbeat, 10_000);
  });
  await page.clock.runFor(60_001);
  await expect(page.locator('[data-today-group="overdue"]')).toContainText('Review the brief');
  await expect(page.locator('[data-today-group="today"]')).toContainText('Prepare the demo');
  await expect(link).toBeFocused();
  await expect(page.getByRole('link', { name: 'Design review', exact: true })).toHaveCount(0);
});

test('a failed calendar still shows tasks and commitments, with an explicit partial result', async ({ page }) => {
  await boot(page, '&today_failure=1');
  await expect(page.locator('[data-today-view]')).toContainText('Results below may be incomplete');
  await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Deliver the draft to Maya', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Design review', exact: true })).toHaveCount(0);
});

test('refresh keeps keyboard focus in Today when the focused record disappears', async ({ page }) => {
  await boot(page);
  await page.getByRole('link', { name: 'Review the brief', exact: true }).focus();
  await page.evaluate(() => {
    document.documentElement.dataset.todayHideTask = 'task-today';
    document.querySelector<HTMLButtonElement>('.today-refresh')!.click();
  });
  await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeFocused();
});

/** ⛔ "Today can be saved and reopens the relative view after reload" WAS HERE.
 *
 *  Deleted, not skipped, and not a coverage loss: the saved view it exercised
 *  stored `{ tab: 'today' }` and NOTHING else — no date, no filter. It was a
 *  bookmark, and D-290 gave Today its own URL plus a drawer seat, so the thing
 *  it saved is now one click away by two routes. Owner's call, 2026-09-22.
 *
 *  ⚠ The pre-D-290 ROWS still exist and are handled rather than retired — see
 *  `src/data/__tests__/d-290-legacy-today-view.test.ts`. Dropping the
 *  vocabulary member would throw on `list` and take an owner's whole saved-view
 *  set down over one row. */
test('a SLOW calendar still shows tasks and commitments, and claims nothing while it waits', async ({ page }) => {
  // ⛔ THE DISTINCTION IS THE POINT. `today_failure=1` (above) covers a source
  // that ERRORS, which `loadToday` already handled. This covers a source that
  // is merely SLOW — held, never answered — which used to blank the entire
  // view behind a bare "Loading Today…" even though tasks and commitments had
  // already returned. Measured before the fix: 0 rows, 0 groups.
  await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
  await page.goto(`${base}&hold_rpc=collection.list#data/today`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const view = page.locator('[data-today-view]');
  await expect(page.getByRole('link', { name: 'Review the brief', exact: true })).toBeVisible();
  await expect(view).not.toContainText('Loading Today');

  // ⛔ AND IT MAKES NO FINISHED-READ CLAIM WHILE A SOURCE IS STILL OUT. "No
  // overdue tasks" and "Nothing due in the next seven days" are statements
  // about a COMPLETED read; asserting them here would be a lie told to a fresh
  // install whose sources have not answered.
  await expect(view).toContainText('Still reading your sources');
  await expect(view).not.toContainText('Nothing due in the next seven days');
  await expect(view).toHaveAttribute('aria-busy', 'true');

  // The calendar event is not invented while its source is silent.
  await expect(page.getByRole('link', { name: 'Design review', exact: true })).toHaveCount(0);
});

test('a fresh install says so on a FINISHED read, and its capture offer opens the shared Create overlay', async ({ page }) => {
  // ⛔ THE ZERO STATE IS THE ONE A NEW OWNER ACTUALLY SEES, AND IT HAD NO
  // BROWSER COVERAGE. The unit suite asserts `renderToday(...)` returns a string
  // containing `data-today-empty` — which is true of markup nobody can reach and
  // of a button wired to nothing. `canCreate` is `opts.openCreateOverlay !==
  // undefined`, so whether the offer renders at all is a property of the COMPOSED
  // app, not of the renderer the unit test calls directly.
  //
  // ⛔ AND EMPTY IS NOT PENDING. `?data=today-empty` answers every Today read
  // with a real, RESOLVED, empty result. Leaving those reads unstubbed would sit
  // on "Loading Today…" forever and every assertion below would pass as absent
  // rather than as pending — a false negative shaped exactly like a missing
  // feature. The `aria-busy=false` + "not Still reading your sources" pair is
  // what pins this to a COMPLETED read: the claim "nothing is due" is only
  // honest once every source has answered.
  await page.clock.install({ time: new Date('2026-09-08T12:00:00-07:00') });
  await page.goto('/full-app-harness.html?data=today-empty#data/today');
  await page.waitForFunction(() => window.__app?.ready === true);

  const view = page.locator('[data-today-view]');
  await expect(view).toHaveAttribute('aria-busy', 'false');
  await expect(view).not.toContainText('Loading Today');
  await expect(view).not.toContainText('Still reading your sources');

  await expect(view.locator('[data-today-empty]')).toBeVisible();
  await expect(view).toContainText('Nothing is due in the next seven days.');
  await expect(view).not.toContainText('Results below may be incomplete');

  // The offer is REACHABLE, not merely rendered — one modal, one commit path, so
  // a capture made from Today is indistinguishable from one made anywhere else.
  await view.getByRole('button', { name: 'Capture something', exact: true }).click();
  await expect(page.locator('[data-recued-create-overlay]')).toBeVisible();
});
