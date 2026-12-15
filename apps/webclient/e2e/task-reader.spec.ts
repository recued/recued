import { expect, test, type Page } from '@playwright/test';
import { calendarTaskIdentity } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';
import { installTaskCalendarFixture } from './helpers/task-calendar-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 900 }, timezoneId: 'America/Los_Angeles' });
type Fixture = Awaited<ReturnType<typeof installTaskReaderFixture>>;
const reader = (page: Page) => page.locator('.work-entity-task-reader');
const editor = (page: Page) => page.locator('.work-entity-dialog[data-kind="task"][data-mode="edit"]');
const contact = (page: Page) => reader(page).getByRole('button', { name: 'Open contact Riley <img src=x>', exact: true });
const project = (page: Page) => reader(page).getByRole('button', { name: 'Open project Launch <img src=x> project', exact: true });
const boot = async (page: Page, prepare?: (fixture: Fixture) => void, hash = '#data/task/task-one') => {
  const fixture = await installTaskReaderFixture(page); prepare?.(fixture);
  await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(reader(page)).toBeVisible();
  return fixture;
};

test('opens a readable task without a draft and completes and reopens only its lifecycle', async ({ page }, info) => {
  const f = await boot(page);
  try {
    await expect(reader(page).getByRole('heading', { name: 'Plan launch <img src=x>', exact: true })).toBeVisible();
    await expect(reader(page)).toContainText(/Nov 1, 2026(?:,| at) 1:30 AM PDT/);
    await expect(reader(page)).toContainText('High'); await expect(reader(page).locator('.work-entity-task-notes')).toHaveText(f.task().body!);
    await expect(reader(page).locator('textarea,input')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { taskMarkupExecuted?: boolean }).taskMarkupExecuted)).toBeUndefined();
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.includes('work-draft') && sessionStorage.getItem(key)?.includes('task-one')))).toEqual([]);
    await expect(project(page)).toBeVisible(); await expect(contact(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath('task-reader-phone.png'), fullPage: true });
    await reader(page).getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(reader(page).locator('[data-task-completion-status]')).toHaveText('Task completed.');
    await reader(page).getByRole('button', { name: 'Reopen', exact: true }).click();
    await expect(reader(page).locator('[data-task-completion-status]')).toHaveText('Task reopened.');
    expect(f.writes).toEqual([{ method: 'work_entity.task.mark_done', args: { id: 'task-one', done: true } }, { method: 'work_entity.task.mark_done', args: { id: 'task-one', done: false } }]);
    expect(f.task().body).toContain('Bring the launch agenda.');
  } finally { f.dispose(); }
});

test('the desktop task pane exposes the work and blocker before opening utility or date actions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const f = await installTaskReaderFixture(page, { reminders: true, taskChecklists: true });
  try {
    f.update({ title: 'Send the revised launch plan', body: 'Send Riley the revised launch plan once the scope is confirmed.', blocks_task_ids: ['task-two'] });
    f.updateTask('task-two', { title: 'Confirm launch scope' });
    await f.rpc('work_entity.upsert', { kind: 'task', id: 'task-one', checklist_edit: {
      expected_revision: 0, steps: [{ id: 'owners', label: 'Confirm the rollout owners' }],
    } });
    expect(f.task().checklist?.steps).toHaveLength(1);
    const writes = f.writes.length;
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task`);
    await page.locator('.work-entity-list-row-button[data-kind="task"][data-entity-id="task-one"]').click();
    const pane = page.getByRole('region', { name: 'Send the revised launch plan', exact: true });
    const heading = pane.getByRole('heading', { name: 'Send the revised launch plan', exact: true });
    const blocker = pane.locator('[data-task-dependency-summary]');
    await expect(blocker).toHaveText('Waiting on 1 task');
    await expect(blocker).toBeInViewport({ ratio: 1 });
    await expect(pane.getByText('Send Riley the revised launch plan once the scope is confirmed.', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(pane.getByRole('checkbox', { name: 'Confirm the rollout owners', exact: true })).toBeInViewport();
    await expect(pane.getByRole('button', { name: 'Complete', exact: true })).toBeInViewport();
    await expect(pane.getByRole('button', { name: 'Close task', exact: true })).toHaveCount(1);

    const tools = pane.getByText('Task tools', { exact: true });
    const find = pane.getByRole('button', { name: 'Find in task', exact: true });
    await expect(find).toBeHidden();
    await heading.press('Control+f');
    const search = pane.getByRole('searchbox', { name: 'Find in this task', exact: true });
    await expect(search).toBeFocused();
    await search.press('Escape');
    await expect(tools).toBeFocused();
    await tools.press('Enter');
    await expect(pane.getByRole('button', { name: 'Copy task details', exact: true })).toBeVisible();
    await expect(pane.getByRole('button', { name: 'Duplicate task', exact: true })).toBeVisible();
    await tools.press('Enter');

    const picker = pane.getByRole('button', { name: 'Pick due date', exact: true });
    await expect(picker).toBeHidden();
    await pane.getByText('Change due date', { exact: true }).press('Enter');
    await picker.click();
    await expect(editor(page)).toBeVisible();
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Send the revised launch plan');
    expect(f.writes).toHaveLength(writes);
  } finally { f.dispose(); }
});

test('edits and saves into the reader, retaining a timed due date down to milliseconds', async ({ page }, info) => {
  const f = await boot(page), due = f.task().due_at;
  try {
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page).getByLabel('Title')).toBeFocused();
    await editor(page).getByLabel('Title').fill('Review the launch');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Review the launch', exact: true })).toBeVisible();
    await expect(reader(page).locator('[data-task-notice]')).toHaveText('Task saved.');
    await expect(reader(page).locator('[data-task-notice]')).toBeFocused();
    expect(f.task().due_at).toBe(due); expect(f.writes).toHaveLength(1);
    await page.screenshot({ path: info.outputPath('task-reader-saved-phone.png'), fullPage: true });
  } finally { f.dispose(); }
});

test('sets a task to repeat, advances it from Today, and resumes a paused series after skipping', async ({ page }) => {
  const f = await installTaskReaderFixture(page, { taskRepeats: true });
  const title = 'Review customer follow-ups';
  f.update({ title, body: 'Review overdue requests.', due_at: Date.parse('2026-10-30T17:00:00Z') });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task/task-one`);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const frequency = editor(page).getByRole('combobox', { name: 'Repeat', exact: true });
    const mode = editor(page).getByRole('combobox', { name: 'Create the next task', exact: true });
    await expect(frequency).toHaveValue('none');
    await expect(mode).toBeHidden();
    await frequency.selectOption('weekly');
    await mode.selectOption('after_completion');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).getByText('Repeat schedule · Every week', { exact: true })).toBeVisible();
    expect(f.writes.at(-1)?.args.repeat).toEqual({
      frequency: 'weekly', mode: 'after_completion', time_zone: 'America/Los_Angeles',
    });

    await page.evaluate(() => { location.hash = '#today'; });
    await page.getByRole('button', { name: `Complete ${title}`, exact: true }).click();
    await expect(page.locator('[data-today-task-notice]')).toHaveText(`Completed “${title}”.`);
    expect(f.task().done).toBe(true);
    const next = f.tasks().find(task => task.title === title && !task.done)!;
    expect(next.due_at).toBe(Date.parse('2026-11-06T18:00:00Z'));
    await page.getByRole('link', { name: title, exact: true }).click();
    await expect(reader(page)).toHaveAttribute('data-task-id', next.id);
    const details = reader(page).locator('details[data-task-section="repeat"]');
    await details.locator('summary').press('Enter');
    await expect(details).toContainText('Completed');
    await details.getByRole('button', { name: 'Pause repeat' }).click();
    await expect(details.getByRole('button', { name: 'Resume repeat' })).toBeFocused();
    await details.getByRole('button', { name: 'Skip this occurrence' }).click();
    await expect(reader(page).locator('[data-task-completion-status]')).toHaveText('Occurrence skipped.');
    await expect(reader(page).getByRole('button', { name: 'Complete', exact: true })).toHaveCount(0);
    expect(f.tasks().filter(task => task.title === title && !task.done)).toEqual([]);

    await reader(page).getByRole('button', { name: 'Close', exact: true }).click();
    const filter = page.getByRole('button', { name: 'Task filters', exact: true });
    if (await filter.isVisible()) await filter.click();
    await page.getByRole('combobox', { name: 'Task status' }).selectOption('paused_repeats');
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await expect(reader(page)).toHaveAttribute('data-task-id', next.id);
    await details.locator('summary').press('Enter');
    await details.getByRole('button', { name: 'Resume repeat' }).click();
    await expect(details.getByRole('button', { name: 'Pause repeat' })).toBeFocused();
    const resumed = f.tasks().filter(task => task.title === title && !task.done);
    expect(resumed.map(task => task.due_at)).toEqual([Date.parse('2026-11-13T18:00:00Z')]);
    await expect(details).toContainText('Skipped');
    await details.getByRole('link', { name: /Nov 13, 2026/ }).click();
    await expect(reader(page)).toHaveAttribute('data-task-id', resumed[0]!.id);
  } finally { f.dispose(); }
});

test('Cancel keeps or discards edits back to the reader, while reload can resume an unfinished edit', async ({ page }) => {
  const f = await boot(page);
  try {
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByLabel('Title').fill('Unfinished launch');
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(editor(page).getByLabel('Title')).toHaveValue('Unfinished launch');
    await page.reload(); await expect(reader(page)).toBeVisible();
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor(page).getByLabel('Title')).toHaveValue('Unfinished launch');
    await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Plan launch <img src=x>', exact: true })).toBeVisible();
    await expect(reader(page).getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('due shortcuts read the current task and enter a recoverable editor for review before saving', async ({ page }) => {
  const f = await boot(page);
  try {
    await reader(page).getByRole('button', { name: 'Due tomorrow', exact: true }).click();
    await expect(editor(page).getByLabel('Due date', { exact: true })).toHaveValue('2026-11-01T01:30');
    expect(f.writes).toEqual([]);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page)).toBeVisible(); expect(f.task().due_at).toBe(Date.parse('2026-11-01T08:30:12.345Z'));
    await reader(page).getByRole('button', { name: 'Clear due date', exact: true }).click();
    await expect(editor(page).getByLabel('Due date', { exact: true })).toHaveValue('');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page)).toContainText('No due date'); expect(f.task().due_at).toBeUndefined();
  } finally { f.dispose(); }
});

test('opens the exact assigned contact and restores task scroll and keyboard focus on Back', async ({ page }) => {
  const f = await boot(page);
  try {
    await expect(contact(page)).toBeVisible(); await contact(page).focus();
    const scroll = await reader(page).locator('.work-entity-task-content').evaluate(el => el.scrollTop);
    await contact(page).press('Enter');
    await expect(page.getByRole('button', { name: '← Back to task', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/#data\/contact\/riley%40example.test$/);
    await page.getByRole('button', { name: '← Back to task', exact: true }).click();
    await expect(contact(page)).toBeFocused();
    expect(await reader(page).locator('.work-entity-task-content').evaluate(el => el.scrollTop)).toBeCloseTo(scroll, -1);
    expect(f.reads.some(read => read.method === 'contact.get' && read.id === f.person.contact_id)).toBe(true); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('nested project and task visits return through their own contexts and browser Back restores the original task', async ({ page }) => {
  const f = await boot(page);
  try {
    await project(page).click(); await expect(page.locator('.project-overview')).toBeVisible();
    await page.locator('[data-action="project-work-open"][data-project-item-id="task-two"]').click();
    await expect(reader(page).getByRole('heading', { name: 'Other task', exact: true })).toBeVisible();
    await project(page).click(); await page.getByRole('button', { name: 'Back to task', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Other task', exact: true })).toBeVisible();
    await reader(page).getByRole('button', { name: 'Back to project', exact: true }).click();
    await page.getByRole('button', { name: 'Back to task', exact: true }).click();
    await expect(reader(page).getByRole('heading', { name: 'Plan launch <img src=x>', exact: true })).toBeVisible();
    await project(page).click(); await page.goBack();
    await expect(project(page)).toBeFocused(); await expect(page).toHaveURL(/#data\/task\/task-one$/); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const state of ['read-only', 'stale', 'pending'] as const) test(`reads a ${state} task and related context without offering writes`, async ({ page }) => {
  const f = await boot(page, fixture => {
    if (state === 'read-only') fixture.writable(false);
    if (state === 'stale') fixture.update({ sync_state: 'stale_unreachable' });
    if (state === 'pending') fixture.update({ pending_write: { staged_at: Date.now(), operation: 'update', dirty_fields: ['title'], state: 'awaiting_verify' } });
  });
  try {
    await expect(reader(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await expect(reader(page).getByRole('button', { name: 'Complete', exact: true })).toHaveCount(0);
    await expect(project(page)).toBeVisible(); await expect(reader(page).locator('.work-entity-task-notes')).toHaveText(f.task().body!); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const fault of ['source-revoked', 'read-failed'] as const) test(`keeps the reader when opening Edit finds ${fault}`, async ({ page }) => {
  const f = await boot(page);
  try {
    if (fault === 'source-revoked') f.writable(false); else f.fail('work_entity.get', 'task-one');
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(reader(page).locator('[data-task-notice]')).toContainText(fault === 'source-revoked' ? 'cannot be edited' : 'Could not open the editor');
    await expect(editor(page)).toHaveCount(0); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('a late related-record open cannot replace a newer task visit', async ({ page }) => {
  const f = await boot(page);
  try {
    await expect(project(page)).toBeVisible(); f.hold('work_entity.get', 'project-one'); await project(page).click();
    await expect.poll(() => f.waiting()).toBe(true);
    await page.evaluate(() => window.__app.setHash('#data/task/task-two'));
    await expect(reader(page).getByRole('heading', { name: 'Other task', exact: true })).toBeVisible();
    f.release(); await expect(project(page)).toBeVisible();
    await expect(page).toHaveURL(/#data\/task\/task-two$/); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('a hidden reader lookup cannot repaint a project query typed in the task editor', async ({ page }) => {
  const f = await boot(page, fixture => fixture.hold('work_entity.get', 'project-one'));
  try {
    await expect.poll(() => f.waiting()).toBe(true);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).getByRole('button', { name: 'More details', exact: true }).click();
    const query = editor(page).getByRole('combobox', { name: 'Parent project', exact: true });
    await expect(query).toHaveValue('Launch <img src=x> project · Recued');
    await query.fill('Other');
    f.release();
    await page.waitForFunction(() => (window as unknown as { __taskReaderSettled: string[] }).__taskReaderSettled.filter(key => key === 'work_entity.get:project-one').length >= 2);
    await expect(query).toHaveValue('Other'); await expect(query).toBeFocused();
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('missing related records are retryable, and activation rechecks a replaced project identity', async ({ page }) => {
  const f = await boot(page, fixture => fixture.removeProject());
  try {
    await expect(reader(page)).toContainText('This project is no longer available.'); f.restoreProject();
    await reader(page).getByRole('button', { name: 'Try again', exact: true }).click(); await expect(project(page)).toBeVisible();
    f.removeProject(); f.restoreProject(2); await project(page).click();
    await expect(reader(page)).toContainText('Could not load this project. Try again.');
    await expect(page.locator('.project-overview')).toHaveCount(0); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('a reused task id cannot open an editor for a different incarnation', async ({ page }) => {
  const f = await boot(page);
  try {
    f.replaceTask(); await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(reader(page)).toContainText('changed identity'); await expect(editor(page)).toHaveCount(0); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const reply of ['lost', 'pending'] as const) test(`an edit with a ${reply} save reply stays in its recoverable editor`, async ({ page }) => {
  const f = await boot(page);
  try {
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click(); await editor(page).getByLabel('Title').fill('Unconfirmed edit'); f.reply(reply);
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor(page).getByRole('alert')).toContainText(reply === 'lost' ? 'lost' : 'not confirmed');
    await expect(editor(page).getByLabel('Title')).toHaveValue('Unconfirmed edit'); await expect(reader(page)).toHaveCount(0); expect(f.writes).toHaveLength(1);
  } finally { f.dispose(); }
});

test('whole-day deadlines retain their calendar date in a western device zone', async ({ page }) => {
  const f = await boot(page, fixture => fixture.update({ due_at: Date.parse('2026-11-01T00:00:00Z') }));
  try { await expect(reader(page)).toContainText('Nov 1, 2026'); await expect(reader(page)).not.toContainText('Oct 31, 2026'); }
  finally { f.dispose(); }
});

test.describe('schedule calendar time for a task', () => {
  const form = (page: Page) => page.getByRole('region', { name: 'Time for task', exact: true });
  const recovery = (page: Page) => page.getByRole('region', { name: 'Unfinished calendar events', exact: true });
  const schedule = (page: Page) => reader(page).getByRole('button', { name: 'Schedule time', exact: true });
  const bootCalendar = async (page: Page, prepare?: (f: Awaited<ReturnType<typeof installTaskCalendarFixture>>) => void, options?: { local: true }) => {
    const f = await installTaskCalendarFixture(page, options);
    try {
      prepare?.(f);
      await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&token=not-for-notes#data/task/task-one`);
      await page.waitForFunction(() => window.__app?.ready === true); await expect(reader(page)).toBeVisible();
      return f;
    } catch (error) { await f.dispose(); throw error; }
  };
  const dates = async (page: Page) => {
    await form(page).getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00');
    await form(page).getByLabel('Ends', { exact: true }).fill('2026-11-02T10:00');
  };
  const reload = async (page: Page) => {
    const accept = (dialog: import('@playwright/test').Dialog) => { void dialog.accept(); }; page.on('dialog', accept);
    try { await page.reload(); } finally { page.off('dialog', accept); }
    await page.waitForFunction(() => window.__app?.ready === true);
  };
  const sourceUrl = () => HARNESS_URL.split(/[?#]/)[0] + '#data/task/task-one';

  test('reviews fresh task details, reserves calendar time and returns without changing the task', async ({ page }, info) => {
    const f = await bootCalendar(page);
    try {
      f.task.update({ title: 'Fresh <review> & planning' }); const before = f.task.task();
      await schedule(page).click();
      await expect(form(page).getByLabel('Title', { exact: true })).toHaveValue(before.title);
      await expect(form(page).getByLabel('Notes (optional)', { exact: true })).toHaveValue('Task: ' + sourceUrl());
      await expect(form(page).getByLabel('Starts', { exact: true })).toHaveValue('');
      await expect(form(page).getByLabel('Ends', { exact: true })).toHaveValue('');
      await expect(form(page)).toContainText('Times in America/Los_Angeles');
      await expect(form(page)).toContainText('does not change the task’s deadline or completion status');
      expect(f.task.writes).toEqual([]); expect(f.calendar.requests).toEqual([]);
      await dates(page); await page.setViewportSize({ width: 1280, height: 960 });
      await form(page).getByRole('heading', { name: 'Time for task', exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('task-calendar-desktop.png'), fullPage: true });
      await form(page).getByRole('button', { name: 'Create event', exact: true }).click();
      await expect(page.locator('.calendar-event')).toContainText(before.title);
      expect(f.calendar.requests).toHaveLength(1); expect(f.calendar.providerCalls()).toBe(1);
      expect(f.calendar.requests[0]).toMatchObject({ summary: before.title, description: 'Task: ' + sourceUrl(),
        task: calendarTaskIdentity(before),
        start_at: Date.parse('2026-11-02T17:00Z'), end_at: Date.parse('2026-11-02T18:00Z'), timezone: 'America/Los_Angeles' });
      for (const key of ['origin', 'due_at', 'done', 'guests', 'assigned_contact_id']) expect(f.calendar.requests[0]).not.toHaveProperty(key);
      const back = page.getByRole('link', { name: 'Back to task', exact: true }); await expect(back).toHaveAttribute('href', '#data/task/task-one');
      await back.click(); await expect(reader(page).getByRole('heading', { name: before.title, exact: true })).toBeVisible();
      expect(f.task.task()).toEqual(before); expect(f.task.writes).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('shows a block after reload and follows rescheduling of the same event', async ({ page }) => {
    const f = await bootCalendar(page, undefined, { local: true });
    const scheduled = reader(page).getByRole('region', { name: 'Scheduled time', exact: true });
    const event = page.locator('.calendar-event');
    try {
      const before = f.task.task();
      await schedule(page).click();
      await form(page).getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00');
      await form(page).getByLabel('Ends', { exact: true }).fill('2026-11-02T09:45');
      await form(page).getByRole('button', { name: 'Create event', exact: true }).click();
      await expect(event.getByRole('button', { name: 'Edit event', exact: true })).toBeVisible();
      const eventHash = new URL(page.url()).hash;
      await page.getByRole('link', { name: 'Back to task', exact: true }).click();
      await expect(scheduled).toContainText('9:45');
      await reload(page);
      await scheduled.getByRole('button', { name: before.title, exact: true }).click();
      await expect.poll(() => new URL(page.url()).hash).toBe(eventHash);
      await event.getByRole('button', { name: 'Edit event', exact: true }).click();
      await event.locator('[data-calendar-event-field="start"]').fill('2026-11-02T14:15');
      await event.locator('[data-calendar-event-field="end"]').fill('2026-11-02T15:00');
      await event.locator('[data-calendar-event-field="description"]').fill('Agenda for the moved block');
      await event.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(event).toContainText('Event saved.');
      await page.goBack();
      await expect(scheduled).toContainText('2:15');
      await expect(scheduled).toContainText('3:00');
      await scheduled.getByRole('button', { name: before.title, exact: true }).click();
      await expect.poll(() => new URL(page.url()).hash).toBe(eventHash);
      await expect(event).toContainText('Agenda for the moved block');
      expect(f.task.task()).toEqual(before);
      expect(f.task.writes).toEqual([]);
      expect(f.calendar.records()).toHaveLength(1);
    } finally { await f.dispose(); }
  });

  test('recovers an untouched time draft and returns to its task on confirmed Cancel', async ({ page }, info) => {
    const f = await bootCalendar(page);
    try {
      const before = f.task.task(); await schedule(page).click();
      await expect.poll(() => new URL(page.url()).hash).toBe('#data/calendar');
      await expect(form(page).getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'primary']));
      await page.screenshot({ path: info.outputPath('task-calendar-phone.png'), fullPage: true });
      await reload(page); await expect(form(page)).toHaveCount(0);
      await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
      await expect(form(page).getByLabel('Title', { exact: true })).toHaveValue(before.title);
      await expect(form(page).getByLabel('Starts', { exact: true })).toHaveValue('');
      await form(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      await form(page).getByRole('button', { name: 'Keep editing', exact: true }).click(); await expect(form(page)).toBeVisible();
      await form(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      await form(page).getByRole('button', { name: 'Discard draft', exact: true }).click();
      await expect(schedule(page)).toBeVisible(); expect(new URL(page.url()).hash).toBe('#data/task/task-one');
      expect(f.task.task()).toEqual(before); expect(f.task.writes).toEqual([]); expect(f.calendar.requests).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('checks a lost creation reply after reload with one calendar reservation and the same task context', async ({ page }) => {
    const f = await bootCalendar(page);
    try {
      const before = f.task.task(); await schedule(page).click(); await dates(page); f.calendar.loseNextReply();
      await form(page).getByRole('button', { name: 'Create event', exact: true }).click();
      await expect(form(page).getByRole('button', { name: 'Check save', exact: true })).toBeVisible();
      await reload(page); await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
      await expect(form(page).getByLabel('Title', { exact: true })).toBeDisabled();
      await form(page).getByRole('button', { name: 'Check save', exact: true }).click();
      await expect(page.getByRole('link', { name: 'Back to task', exact: true })).toBeVisible();
      expect(f.calendar.requests).toHaveLength(2); expect(f.calendar.requests[1]).toEqual(f.calendar.requests[0]);
      expect(f.calendar.providerCalls()).toBe(1); expect(f.task.task()).toEqual(before); expect(f.task.writes).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('preserves an older calendar draft while a task reserves a separate new draft', async ({ page }) => {
    const f = await bootCalendar(page);
    try {
      await reader(page).getByRole('button', { name: 'Back to tasks', exact: true }).click();
      await page.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('calendar');
      await page.getByRole('button', { name: 'New event', exact: true }).click();
      await page.getByRole('region', { name: 'New event', exact: true }).getByLabel('Title', { exact: true }).fill('Keep my calendar draft');
      await reload(page); await expect(recovery(page)).toContainText('Keep my calendar draft');
      await page.evaluate(() => window.__app.setHash('#data/task/task-one')); await schedule(page).click();
      await expect(form(page)).toBeVisible(); await expect(recovery(page)).toContainText('Keep my calendar draft');
      await form(page).getByRole('button', { name: 'Cancel', exact: true }).click(); await form(page).getByRole('button', { name: 'Discard draft', exact: true }).click();
      await expect(schedule(page)).toBeVisible();
      await reader(page).getByRole('button', { name: 'Back to tasks', exact: true }).click();
      await page.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('calendar');
      await expect(recovery(page)).toContainText('Keep my calendar draft'); expect(f.calendar.requests).toEqual([]); expect(f.task.writes).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('retires a delayed task check and lets another task start its own time draft', async ({ page }) => {
    const f = await bootCalendar(page);
    try {
      f.task.hold('work_entity.get', 'task-one'); await schedule(page).click(); await expect.poll(f.task.waiting).toBe(true);
      await page.evaluate(() => window.__app.setHash('#data/task/task-two'));
      await expect(reader(page).getByRole('heading', { name: 'Other task', exact: true })).toBeVisible();
      await schedule(page).click(); await expect(form(page)).toBeVisible();
      await form(page).getByLabel('Title', { exact: true }).fill('Keep this newer block'); f.task.release();
      await expect(form(page).getByLabel('Title', { exact: true })).toHaveValue('Keep this newer block');
      expect(f.task.writes).toEqual([]); expect(f.calendar.requests).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('allows retry after an interrupted task read and refuses a replacement identity', async ({ page }) => {
    const f = await bootCalendar(page);
    try {
      f.task.fail('work_entity.get', 'task-one'); await schedule(page).click(); await expect(reader(page)).toContainText('interrupted');
      await expect(form(page)).toHaveCount(0); f.task.fail('work_entity.get', 'task-one', false);
      await schedule(page).click(); await expect(form(page)).toBeVisible();
      await form(page).getByRole('button', { name: 'Cancel', exact: true }).click(); await form(page).getByRole('button', { name: 'Discard draft', exact: true }).click();
      await expect(schedule(page)).toBeVisible(); f.task.replaceTask(); await schedule(page).click();
      await expect(reader(page)).toContainText('different identity'); await expect(form(page)).toHaveCount(0);
      expect(f.task.writes).toEqual([]); expect(f.calendar.requests).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('refuses a task completed after it was opened and omits scheduling when that completed state is read', async ({ page }) => {
    const f = await bootCalendar(page);
    try {
      f.task.update({ done: true }); await schedule(page).click();
      await expect(reader(page)).toContainText('completed, unavailable or awaiting source confirmation'); await expect(form(page)).toHaveCount(0);
      await reload(page); await expect(reader(page)).toBeVisible(); await expect(schedule(page)).toHaveCount(0);
      expect(f.task.task().done).toBe(true); expect(f.task.writes).toEqual([]); expect(f.calendar.requests).toEqual([]);
    } finally { await f.dispose(); }
  });

  test('can schedule an open read-only task using independently checked calendar authority', async ({ page }) => {
    const f = await bootCalendar(page, f => f.task.writable(false));
    try {
      const before = f.task.task(); await expect(reader(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
      await schedule(page).click(); await dates(page); await form(page).getByRole('button', { name: 'Create event', exact: true }).click();
      await expect(page.locator('.calendar-event')).toContainText(before.title);
      expect(f.calendar.requests).toHaveLength(1); expect(f.calendar.requests[0]).not.toHaveProperty('guests');
      expect(f.task.task()).toEqual(before); expect(f.task.writes).toEqual([]);
    } finally { await f.dispose(); }
  });
});

test('clearing the assigned-contact picker removes the native task assignment and survives reopening', async ({ page }, info) => {
  const f = await boot(page), before = f.task();
  try {
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const details = editor(page).getByRole('button', { name: 'More details', exact: true });
    if (await details.isVisible()) await details.click();
    const picker = editor(page).locator('[data-ref-picker="form-ref-assigned_contact"]');
    await expect(picker.locator('[data-ref-picker-value]')).toHaveValue(before.assigned_contact_id!);
    await picker.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await expect(picker.getByRole('combobox')).toHaveValue('');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader(page).locator('[data-task-notice]')).toHaveText('Task saved.');
    expect(f.writes.map(row => row.args)).toEqual([{ kind: 'task', id: before.id, clear_assigned_contact: true }]);
    const { assigned_contact_id: _removed, ...other } = before;
    expect(f.task()).toEqual({ ...other, updated_at: before.updated_at + 1000, last_seen_at: before.last_seen_at + 1000 });
    await page.reload(); await page.waitForFunction(() => window.__app?.ready === true);
    await expect(reader(page).getByRole('button', { name: 'Open contact Riley <img src=x>', exact: true })).toHaveCount(0);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    if (await details.isVisible()) await details.click(); await expect(picker.getByRole('combobox')).toHaveValue('');
    await page.screenshot({ path: info.outputPath('task-unassigned-phone.png'), fullPage: true });
  } finally { f.dispose(); }
});


test('reviews a pending Todoist title, requires a fresh comparison, and reopens the same task for editing', async ({ page }) => {
  const f = await installTaskReaderFixture(page, { taskPendingTitleReview: true });
  const id = 'todoist-pending-title';
  const sourceId = 'todoist.work.task';
  f.registerSource(sourceId, 'task', true, 'connection');
  f.seedTask(id, { title: 'Saved in Recued <local>', source_id: sourceId, source_record_id: 'provider-task',
    connection_id: 'work', body: 'Local task notes.' });
  f.taskPending(id, { staged_at: Date.parse('2026-10-31T18:00:00Z'), operation: 'update', dirty_fields: ['title'], state: 'pending' });
  let todoistTitle = 'Current in Todoist <remote>';
  let revision = 'a'.repeat(64);
  const attempts: unknown[] = [];
  f.fixtureCaller((method, args) => {
    if (method === 'work_entity.task.pending_title.review') return { result: {
      recued_title: f.task(id).title, todoist_title: todoistTitle, expected_revision: revision,
    } };
    if (method === 'work_entity.task.pending_title.use_source') {
      attempts.push(args);
      if (args.expected_revision !== revision) return { error: { code: 'resource_changed', message: 'The title changed.' } };
      f.updateTask(id, { title: todoistTitle });
      f.taskPending(id);
      return { result: { entity: { _kind: 'task', ...f.task(id) } } };
    }
    return undefined;
  });
  try {
    const address = '#data/task/' + id;
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple${address}`);
    const review = reader(page).getByRole('button', { name: 'Review pending edit', exact: true });
    await review.click();
    const dialog = page.getByRole('dialog', { name: 'Review pending title edit', exact: true });
    await expect(dialog).toContainText('Saved in Recued <local>');
    await expect(dialog).toContainText(todoistTitle);
    const useSource = dialog.getByRole('button', { name: 'Use Todoist’s version', exact: true });
    todoistTitle = 'Newer title from Todoist'; revision = 'b'.repeat(64);
    await useSource.click();
    await expect(dialog.getByRole('alert')).toContainText('Review both titles again.');
    expect(f.task(id).title).toBe('Saved in Recued <local>');
    await dialog.getByRole('button', { name: 'Review again', exact: true }).click();
    await expect(dialog).toContainText(todoistTitle);
    await useSource.click();
    await expect(dialog).toHaveCount(0);
    await expect(reader(page).getByRole('heading', { name: todoistTitle, exact: true })).toBeVisible();
    await expect(reader(page).getByText('Todoist title accepted.', { exact: true })).toBeFocused();
    await expect.poll(() => new URL(page.url()).hash).toBe(address);
    await expect(review).toHaveCount(0);
    await reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page).getByLabel('Title')).toHaveValue(todoistTitle);
    expect(attempts).toEqual(['a', 'b'].map(value => ({ task_id: id, expected_revision: value.repeat(64) })));
    expect(f.task(id)).toMatchObject({ source_record_id: 'provider-task', body: 'Local task notes.' });
  } finally { f.dispose(); }
});
