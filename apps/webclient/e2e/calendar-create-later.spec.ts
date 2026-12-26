import { expect, test, type Page } from '@playwright/test';
import { openMailActions } from './helpers/mail-compose.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCalendarRecoveryFixture } from './helpers/calendar-recovery-fixture.js';
import { installMailCalendarEventFixture } from './helpers/mail-calendar-event-fixture.js';
import { installTaskCalendarFixture } from './helpers/task-calendar-fixture.js';
import { serializeSourceRecordAddress } from '../src/shell/route.js';
import type { CalendarRecoveryEntry } from '../src/data/calendar-draft-recovery.js';

installFullAppHooks();
test.use({ timezoneId: 'America/Los_Angeles' });
const form = (page: Page, name = 'New event') => page.getByRole('region', { name, exact: true });
const recovery = (page: Page) => page.getByRole('region', { name: 'Unfinished calendar events', exact: true });
const later = (page: Page) => page.getByRole('button', { name: 'Keep draft for later', exact: true });
const tasks = (page: Page) => page.getByRole('tab', { name: 'Tasks', exact: true });
const stored = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('recued.calendar.draft-recovery.v1:'))
  .flatMap(key => JSON.parse(sessionStorage.getItem(key)!) as CalendarRecoveryEntry[]));
const go = async (page: Page, hash = '#data/calendar') => {
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed&server_profiles=multiple${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};
const boot = async (page: Page) => {
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
  const fixture = await installCalendarRecoveryFixture(page); await go(page); return fixture;
};
const open = async (page: Page, title: string) => {
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  await expect(form(page).getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'primary']));
  await form(page).getByLabel('Title', { exact: true }).fill(title);
};
const returnToCalendar = (page: Page) => page.evaluate(() => window.__app.setHash('#data/calendar'));

const createWeeklyEvent = async (page: Page, title: string, starts: string, ends: string, until: string) => {
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const editor = form(page);
  await editor.getByLabel('Title', { exact: true }).fill(title);
  await editor.getByLabel('Starts', { exact: true }).fill(starts);
  await editor.getByLabel('Ends', { exact: true }).fill(ends);
  await editor.getByLabel('Repeats', { exact: true }).selectOption('weekly');
  await editor.getByLabel('Ends on', { exact: true }).fill(until);
  await editor.getByRole('button', { name: 'Create series', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Series created on this server.' })).toBeVisible();
};
const openSeriesMove = async (page: Page, recordId: string, sourceId: string) => {
  await page.evaluate(hash => window.__app.setHash(hash), serializeSourceRecordAddress({
    tab: 'calendar', collectionSlug: 'work', recordId,
  }));
  const detail = page.locator('.calendar-event');
  await detail.getByText(sourceId, { exact: true }).waitFor({ state: 'attached' });
  await detail.getByText('More', { exact: true }).click();
  await detail.getByRole('button', { name: 'Reschedule this and following', exact: true }).click();
  return detail.getByRole('region', { name: 'Reschedule this and following', exact: true });
};


test('keeps the desktop event actions and keyboard focus visible while preserving the draft on resize', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const f = await boot(page);
  try {
    await open(page, 'Delivery review');
    const editor = form(page);
    const notes = editor.getByLabel('Notes (optional)', { exact: true });
    const guest = editor.getByLabel('Add guests', { exact: true });
    const focusClearsFooter = () => editor.evaluate(el => {
      const active = el.ownerDocument.activeElement;
      const footer = el.querySelector('.calendar-create-footer');
      const host = el.closest('[data-recued-webclient-content]');
      if (!active || !el.contains(active) || !footer || !host) return false;
      const focused = active.getBoundingClientRect();
      return focused.top >= host.getBoundingClientRect().top && focused.bottom <= footer.getBoundingClientRect().top;
    });
    const guests = ['river@example.test', 'ellie@example.test', 'warehouse-coordination@example.test'];
    for (const address of guests) {
      await guest.fill(address);
      await guest.press('Enter');
    }
    const create = editor.getByRole('button', { name: 'Create and send invitations', exact: true });
    const cancel = editor.getByRole('button', { name: 'Cancel', exact: true });
    await page.locator('[data-recued-webclient-content]').evaluate(el => { el.scrollTop = 0; });
    await expect(create).toBeInViewport({ ratio: 0.95 });
    await expect(cancel).toBeInViewport({ ratio: 0.95 });

    await notes.fill('Hold for review before inviting.');
    await notes.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 15));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(notes).toBeFocused();
    await expect(notes).toHaveValue('Hold for review before inviting.');
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(notes).toBeFocused();
    expect(await notes.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([5, 15]);
    await expect.poll(focusClearsFooter).toBe(true);
    await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Delivery review');
    await expect(editor.getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'primary']));
    const clear = editor.getByRole('button', { name: 'Clear guests', exact: true });
    const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(nextControl);
    await expect(clear).toBeFocused();
    await expect.poll(focusClearsFooter).toBe(true);
    for (const address of guests) await expect(editor.getByText(address, { exact: true })).toBeVisible();
    await expect(create).toBeInViewport({ ratio: 0.95 });
    await cancel.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Leave this event?', exact: true });
    await dialog.getByRole('button', { name: 'Discard draft', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: 'New event', exact: true })).toBeFocused();
    expect(f.requests).toEqual([]);
  } finally { await f.dispose(); }
});

test('keeps exact new-event fields through navigation, traverses every choice by keyboard and resumes from Universal Search', async ({ page }, info) => {
  const f = await boot(page);
  try {
    await open(page, 'Kestrel event draft'); const editor = form(page);
    await editor.getByLabel('Starts', { exact: true }).fill('2026-11-01T01:30');
    await editor.getByLabel('Ends', { exact: true }).fill('2026-11-01T03:00');
    await editor.getByLabel('Which start time?', { exact: true }).selectOption(String(Date.parse('2026-11-01T09:30Z')));
    await editor.getByLabel('Location (optional)', { exact: true }).fill('Room 5');
    await editor.getByLabel('Add guests', { exact: true }).fill('ada@example.test'); await editor.getByLabel('Add guests', { exact: true }).press('Enter');
    await editor.getByLabel('Add guests', { exact: true }).fill('Still choosing');
    await editor.getByLabel('Notes (optional)', { exact: true }).fill('\nLatest notes\n');
    await tasks(page).click();
    const dialog = page.getByRole('alertdialog', { name: 'Leave this event?', exact: true });
    const editing = dialog.getByRole('button', { name: 'Keep editing', exact: true }), discard = dialog.getByRole('button', { name: 'Discard draft', exact: true });
    await expect(editing).toBeFocused(); await page.keyboard.press('Tab'); await expect(later(page)).toBeFocused();
    await page.keyboard.press('Tab'); await expect(discard).toBeFocused(); await page.keyboard.press('Tab'); await expect(editing).toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(discard).toBeFocused(); await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0); await expect(editor.getByLabel('Title', { exact: true })).toBeFocused();
    await tasks(page).click(); await page.setViewportSize({ width: 390, height: 844 }); await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath('keep-new-event-phone.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 }); await expect(tasks(page)).toBeVisible(); await later(page).click();
    await expect(tasks(page)).toHaveAttribute('aria-selected', 'true'); expect(f.requests).toEqual([]);
    const kept = (await stored(page))[0]!; expect(kept.values.draft.guestQuery).toBe('Still choosing');
    await page.evaluate(() => window.__app.setHash('#data/search')); await page.getByRole('searchbox', { name: 'Search everything', exact: true }).fill('Kestrel event draft');
    await page.getByRole('region', { name: 'Unfinished work search results', exact: true }).locator('[data-recovery-draft-key]').click();
    await expect(editor.getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'primary']));
    await expect(editor.getByLabel('Notes (optional)', { exact: true })).toHaveValue('\nLatest notes\n');
    await expect(editor.getByLabel('Location (optional)', { exact: true })).toHaveValue('Room 5');
    await expect(editor.getByLabel('Starts', { exact: true })).toHaveValue('2026-11-01T01:30');
    await expect(editor.getByLabel('Which start time?', { exact: true })).toHaveValue(String(Date.parse('2026-11-01T09:30Z')));
    await expect(editor.getByLabel('Add guests', { exact: true })).toHaveValue('Still choosing'); await expect(editor).toContainText('Times in America/Los_Angeles');
    await editor.getByLabel('Add guests', { exact: true }).fill(''); expect(f.requests).toEqual([]);
    await editor.getByRole('button', { name: 'Create and send invitations', exact: true }).click();
    await expect(page.locator('.calendar-event')).toContainText('Kestrel event draft');
    expect(f.requests).toHaveLength(1); expect(f.requests[0]).toMatchObject({ creation_id: kept.values.creationId,
      timezone: 'America/Los_Angeles', start_at: Date.parse('2026-11-01T09:30Z'), end_at: Date.parse('2026-11-01T11:00Z'),
      description: '\nLatest notes\n', location: 'Room 5', guests: [{ email: 'ada@example.test' }] });
    expect(f.providerCalls()).toBe(1); expect(await stored(page)).toEqual([]);
  } finally { await f.dispose(); }
});

test('keeps the form and destination pending after failed persistence or read-back and leaves only after a verified retry', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem, getItem = Storage.prototype.getItem;
    Storage.prototype.setItem = function(key, value) { if (key.startsWith('recued.calendar.draft-recovery.v1:') && document.documentElement.dataset.keepWriteBlocked === '1') throw new DOMException('Full', 'QuotaExceededError'); setItem.call(this, key, value); };
    Storage.prototype.getItem = function(key) { if (key.startsWith('recued.calendar.draft-recovery.v1:') && document.documentElement.dataset.keepReadBlocked === '1') throw new DOMException('Unavailable', 'SecurityError'); return getItem.call(this, key); };
  });
  const f = await boot(page);
  try {
    await open(page, 'Draft with blocked storage');
    await page.evaluate(() => { document.documentElement.dataset.keepWriteBlocked = '1'; });
    await form(page).getByLabel('Notes (optional)', { exact: true }).fill('The latest details'); await tasks(page).click(); await later(page).click();
    await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('could not be confirmed');
    await expect(tasks(page)).toHaveAttribute('aria-selected', 'false'); expect(f.requests).toEqual([]);
    await page.evaluate(() => { document.documentElement.dataset.keepWriteBlocked = '0'; });
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await form(page).getByLabel('Notes (optional)', { exact: true }).fill('The final details');
    await expect(page.locator('[data-calendar-recovery-status]')).toHaveText('Event details kept in this tab.');
    await page.evaluate(() => { document.documentElement.dataset.keepReadBlocked = '1'; }); await tasks(page).click(); await later(page).click();
    await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('could not be confirmed'); await expect(tasks(page)).toHaveAttribute('aria-selected', 'false');
    await page.evaluate(() => { document.documentElement.dataset.keepReadBlocked = '0'; }); await later(page).click();
    await expect(tasks(page)).toHaveAttribute('aria-selected', 'true'); await returnToCalendar(page);
    await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(form(page).getByLabel('Notes (optional)', { exact: true })).toHaveValue('The final details'); expect(f.requests).toEqual([]);
  } finally { await f.dispose(); }
});

test('blocks leaving during creation and keeps an interrupted invitation unchanged for an idempotent Check save', async ({ page }) => {
  const f = await boot(page);
  try {
    await open(page, 'Invitation to check later'); const editor = form(page);
    await editor.getByLabel('Add guests', { exact: true }).fill('ada@example.test'); await editor.getByLabel('Add guests', { exact: true }).press('Enter');
    f.holdNextProvider(); f.loseNextReply(); await editor.getByRole('button', { name: 'Create and send invitations', exact: true }).click();
    await expect.poll(f.pending).toBe(true); await tasks(page).click(); await expect(tasks(page)).toHaveAttribute('aria-selected', 'false');
    await expect(later(page)).toHaveCount(0); await expect(editor.getByRole('button', { name: 'Saving…', exact: true })).toBeFocused();
    f.release(); await expect(editor.getByRole('button', { name: 'Check save', exact: true })).toBeVisible();
    const original = await stored(page); expect(original[0]?.status).toBe('unknown'); const sent = structuredClone(f.requests[0]!);
    await tasks(page).click(); await expect(page.getByRole('alertdialog')).toContainText('may already exist'); await later(page).click();
    await expect(tasks(page)).toHaveAttribute('aria-selected', 'true'); expect(await stored(page)).toEqual(original); expect(f.requests).toEqual([sent]);
    await returnToCalendar(page); await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor.getByLabel('Title', { exact: true })).toBeDisabled(); expect(f.requests).toEqual([sent]);
    await editor.getByRole('button', { name: 'Check save', exact: true }).click(); await expect(page.locator('.calendar-event')).toContainText('Invitation to check later');
    expect(f.requests).toEqual([sent, sent]); expect(f.providerCalls()).toBe(1); expect(await stored(page)).toEqual([]);
  } finally { await f.dispose(); }
});

test('previews weekly local times across the clock change and checks an interrupted series save once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await boot(page);
  try {
    f.setWeeklyRepeat(true);
    await open(page, 'Sunday project review');
    const editor = form(page);
    await editor.getByLabel('Starts', { exact: true }).fill('2026-10-25T09:00');
    await editor.getByLabel('Ends', { exact: true }).fill('2026-10-25T10:00');
    await editor.getByLabel('Repeats', { exact: true }).selectOption({ label: 'Every week on Sunday' });
    const endDate = editor.getByLabel('Ends on (optional)', { exact: true });
    await endDate.fill('2026-11-01');
    const dates = editor.locator('[data-calendar-series-preview]').getByRole('listitem');
    await expect(dates).toHaveText([/Oct 25.*9:00/, /Nov 1.*9:00/]);
    await page.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('task');
    await later(page).click();
    await returnToCalendar(page);
    await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(endDate).toHaveValue('2026-11-01');

    f.loseNextReply();
    await editor.getByRole('button', { name: 'Create series', exact: true }).click();
    const checkSave = editor.getByRole('button', { name: 'Check save', exact: true });
    await expect(checkSave).toBeVisible();
    expect(f.requests[0]).toMatchObject({ start_at: Date.parse('2026-10-25T16:00Z'), timezone: 'America/Los_Angeles',
      repeat: { frequency: 'weekly', until_date: '2026-11-01' } });
    await page.reload();
    await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(endDate).toHaveValue('2026-11-01');
    await expect(endDate).toBeDisabled();
    await checkSave.click();
    await expect(page.getByRole('status').filter({ hasText: 'Series created in Google Calendar' })).toBeVisible();
    expect(f.requests[1]).toEqual(f.requests[0]);
    expect(f.providerCalls()).toBe(1);
    expect(await stored(page)).toEqual([]);
  } finally { await f.dispose(); }
});

test('creates a Recued calendar series and manages one occurrence or the remaining dates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
  const f = await installCalendarRecoveryFixture(page, undefined, { local: true });
  try {
    await go(page);
    await page.getByRole('button', { name: 'New event', exact: true }).click();
    const editor = form(page);
    await expect(editor.getByLabel('Calendar', { exact: true })).toHaveValue(JSON.stringify(['work', 'local']));
    await editor.getByLabel('Title', { exact: true }).fill('Weekly rehearsal');
    await editor.getByLabel('Starts', { exact: true }).fill('2026-10-25T16:00');
    await editor.getByLabel('Ends', { exact: true }).fill('2026-10-25T17:00');
    await editor.getByLabel('Repeats', { exact: true }).selectOption({ label: 'Every week on Sunday' });
    const end = editor.getByLabel('Ends on', { exact: true });
    const create = editor.getByRole('button', { name: 'Create series', exact: true });
    await create.click();
    expect(await end.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
    expect(f.requests).toHaveLength(0);
    await end.fill('2026-11-22');
    const preview = editor.locator('[data-calendar-series-preview]');
    await expect(preview).toContainText('5 occurrences');
    await expect(preview.getByRole('listitem')).toHaveText([/Oct 25.*4:00/, /Nov 1.*4:00/, /Nov 8.*4:00/]);
    f.loseNextReply();
    await create.click();
    await editor.getByRole('button', { name: 'Check save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Series created on this server.' })).toBeVisible();

    const rows = f.records();
    expect(rows).toHaveLength(5);
    expect(f.requests[0]).toEqual(f.requests[1]);
    const openOccurrence = async (index: number) => {
      await page.evaluate(hash => window.__app.setHash(hash), serializeSourceRecordAddress({
        tab: 'calendar', collectionSlug: 'work', recordId: rows[index]!.record_id,
      }));
      const detail = page.locator('.calendar-event');
      await detail.getByRole('heading', { name: 'Weekly rehearsal', exact: true }).waitFor();
      await detail.getByText(rows[index]!.source_id, { exact: true }).waitFor({ state: 'attached' });
      await detail.getByText('More', { exact: true }).click();
      return detail;
    };
    const second = await openOccurrence(1);
    await second.getByRole('button', { name: 'Skip this occurrence', exact: true }).click();
    const skip = second.getByRole('region', { name: 'Skip this occurrence', exact: true });
    f.loseNextSeriesReply();
    await skip.getByRole('button', { name: 'Skip this occurrence', exact: true }).click();
    await skip.getByRole('button', { name: 'Retry change', exact: true }).click();
    await expect(second.getByRole('status').filter({ hasText: 'Occurrence skipped.' })).toBeVisible();
    expect(f.records().map(record => record.hot_fields.status)).toEqual(['confirmed', 'cancelled', 'confirmed', 'confirmed', 'confirmed']);

    const fourth = await openOccurrence(3);
    await fourth.getByRole('button', { name: 'End series from here', exact: true }).click();
    const finish = fourth.getByRole('region', { name: 'End series from here', exact: true });
    await expect(finish).toContainText('Cancel 2 occurrences from this date onward.');
    await finish.getByRole('button', { name: 'End series from here', exact: true }).click();
    await expect(fourth.getByRole('status').filter({ hasText: 'Series ended from this date.' })).toBeVisible();
    expect(f.records().map(record => record.hot_fields.status)).toEqual(['confirmed', 'cancelled', 'confirmed', 'cancelled', 'cancelled']);
  } finally { await f.dispose(); }
});

for (const [width, height] of [[390, 720], [1280, 800]] as const) {
  test(`gives a class its own alert, then changes it on later dates and puts one back at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
    const f = await installCalendarRecoveryFixture(page, undefined, { local: true });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const alerts = () => f.records().map(record => f.get(record.source_id).event.alerts?.join() ?? 'usual');
    try {
      await go(page);
      await page.getByRole('button', { name: 'New event', exact: true }).click();
      const editor = form(page), chosen = editor.getByLabel('Alert', { exact: true });
      await editor.getByLabel('Title', { exact: true }).fill('Maths');
      await editor.getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00');
      await editor.getByLabel('Ends', { exact: true }).fill('2026-11-02T10:00');
      await editor.getByLabel('Repeats', { exact: true }).selectOption('weekly');
      await editor.getByLabel('Ends on', { exact: true }).fill('2026-11-30');
      await expect(chosen.locator('option:checked')).toHaveText('15 minutes before (your usual)');
      await chosen.selectOption({ label: '30 minutes before' });
      await chosen.scrollIntoViewIfNeeded(); await expect(chosen).toBeInViewport({ ratio: 0.95 }); expect(await fits()).toBe(true);
      await editor.getByRole('button', { name: 'Create series', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Series created on this server.' })).toBeVisible();
      expect(alerts()).toEqual(['30', '30', '30', '30', '30']);

      await page.evaluate(hash => window.__app.setHash(hash), serializeSourceRecordAddress({
        tab: 'calendar', collectionSlug: 'work', recordId: f.records()[1]!.record_id }));
      const detail = page.locator('.calendar-event'), panel = detail.getByRole('region', { name: 'Change alert', exact: true });
      const row = detail.locator('.calendar-event-schedule > div').filter({ hasText: /^Alert/ });
      const change = async () => { await detail.getByText('More', { exact: true }).click(); await detail.getByRole('button', { name: 'Change alert', exact: true }).click(); };
      await expect(row).toHaveText(/Alert\s*30 minutes before/);
      await change();
      const select = panel.getByRole('combobox', { name: 'Alert', exact: true });
      await expect(select).toBeFocused();
      await expect(panel.getByRole('radio', { name: 'This date and the 3 after it, on Mon', exact: true })).toBeChecked();
      await select.selectOption({ label: '1 hour before' });
      const save = panel.getByRole('button', { name: 'Save alert', exact: true });
      await save.scrollIntoViewIfNeeded(); await expect(save).toBeInViewport({ ratio: 0.95 }); expect(await fits()).toBe(true);
      await save.click();
      await expect(detail.getByRole('status').filter({ hasText: 'Alert saved for 4 dates.' })).toBeVisible();
      await expect(row).toHaveText(/Alert\s*1 hour before/); expect(alerts()).toEqual(['30', '60', '60', '60', '60']);

      await change();
      await panel.getByText('This date only', { exact: true }).click();
      await expect(panel.getByRole('radio', { name: 'This date only', exact: true })).toBeChecked();
      await select.selectOption({ label: '15 minutes before (your usual)' });
      await save.click();
      await expect(detail.getByRole('status').filter({ hasText: 'Alert saved for this date.' })).toBeVisible();
      await expect(row).toHaveText(/Alert\s*15 minutes before \(your usual\)/); expect(alerts()).toEqual(['30', 'usual', '60', '60', '60']);
    } finally { await f.dispose(); }
  });
}

test('creates a monthly event whose choices follow the date as it is changed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
  const f = await installCalendarRecoveryFixture(page, undefined, { local: true });
  try {
    await go(page);
    await page.getByRole('button', { name: 'New event', exact: true }).click();
    const editor = form(page), repeats = editor.getByLabel('Repeats', { exact: true }), chosen = repeats.locator('option:checked');
    await editor.getByLabel('Title', { exact: true }).fill('Budget meeting');
    await expect(chosen).toHaveText('Does not repeat');
    await editor.getByLabel('Starts', { exact: true }).fill('2026-11-16T09:00');
    await editor.getByLabel('Ends', { exact: true }).fill('2026-11-16T10:00');
    await repeats.selectOption({ label: 'Every month on the third Monday' });
    await expect(repeats).toBeFocused();
    const starts = editor.getByLabel('Starts', { exact: true });
    await starts.fill('2026-11-18T09:00');
    await expect(starts).toBeFocused();
    await expect(chosen).toHaveText('Every month on the third Wednesday');
    await editor.getByLabel('Ends', { exact: true }).fill('2026-11-18T10:00');
    await editor.getByLabel('Ends on', { exact: true }).fill('2027-04-30');
    const preview = editor.locator('[data-calendar-series-preview]');
    await expect(preview).toContainText('6 occurrences');
    await expect(preview.getByRole('listitem')).toHaveText([/Nov 18.*9:00/, /Dec 16.*9:00/, /Jan 20.*9:00/]);
    await editor.getByRole('button', { name: 'Create series', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Series created on this server.' })).toBeVisible();
    expect(f.records()).toHaveLength(6);
  } finally { await f.dispose(); }
});

test('reviews and reschedules weekly local dates across daylight saving through existing event links', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
  const f = await installCalendarRecoveryFixture(page, undefined, { local: true });
  try {
    await go(page);
    await createWeeklyEvent(page, 'Weekly pickup', '2026-10-25T16:00', '2026-10-25T17:00', '2026-11-15');
    const rows = f.records();
    const firstAffected = rows[1]!;
    const region = await openSeriesMove(page, firstAffected.record_id, firstAffected.source_id);
    const detail = page.locator('.calendar-event');
    const start = region.getByLabel('New start');
    await expect(start).toBeFocused();
    await start.fill('2026-10-31T16:00');
    await region.getByRole('button', { name: 'Review dates', exact: true }).click();
    await expect(region.getByRole('heading', { name: 'Reschedule this and following?' })).toBeFocused();
    await expect(region.getByRole('region', { name: 'Current occurrence' })).toContainText(/Sunday.*Nov 1.*4:00.*PST/);
    await expect(region.getByRole('region', { name: 'Proposed occurrence' })).toContainText(/Saturday.*Oct 31.*4:00.*PDT/);
    const preview = region.getByRole('list', { name: 'New dates', includeHidden: true });
    await expect(preview).toBeHidden();
    await region.getByText('All 3 proposed dates', { exact: true }).click();
    await expect(preview).toBeVisible();
    await expect(preview.getByRole('listitem')).toHaveText([/Oct 31.*4:00/, /Nov 7.*4:00/, /Nov 14.*4:00/]);
    expect(f.records()).toEqual(rows);
    f.loseNextSeriesReply();
    await region.getByRole('button', { name: 'Reschedule 3 occurrences', exact: true }).click();
    const retry = region.getByRole('button', { name: 'Retry change', exact: true });
    await expect(retry).toBeFocused();
    await expect(preview).toBeVisible();
    await retry.click();
    await expect(detail.getByRole('status').filter({ hasText: 'Rescheduled 3 occurrences.' })).toBeVisible();
    const moved = f.records();
    expect(moved.map(row => row.record_id)).toEqual(rows.map(row => row.record_id));
    expect(moved.slice(1).map(row => row.hot_fields.start_at)).toEqual(
      ['2026-10-31T23:00Z', '2026-11-08T00:00Z', '2026-11-15T00:00Z'].map(value => Date.parse(value)));
    await page.evaluate(hash => window.__app.setHash(hash), serializeSourceRecordAddress({
      tab: 'calendar', collectionSlug: 'work', recordId: rows[3]!.record_id,
    }));
    await expect(detail.getByRole('heading', { name: 'Weekly pickup', exact: true })).toBeVisible();
    await expect(detail).toContainText(/November 14.*4:00/);
  } finally { await f.dispose(); }
});

for (const screen of [
  { name: 'desktop', width: 1280, height: 620, touch: false },
  { name: 'touch', width: 390, height: 620, touch: true },
]) {
  test.describe(`weekly series review on ${screen.name}`, () => {
    test.use({ viewport: { width: screen.width, height: screen.height }, isMobile: screen.touch, hasTouch: screen.touch });

    test('shows the comparison and decision together and reveals all dates in the page scroll', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-10-31T12:00Z'));
      const f = await installCalendarRecoveryFixture(page, undefined, { local: true });
      try {
        await go(page);
        await createWeeklyEvent(page, 'Weekly planning', '2026-11-02T16:00', '2026-11-02T17:00', '2027-01-18');
        const original = f.records();
        expect(original).toHaveLength(12);
        const anchor = original.find(row => row.hot_fields.start_at === Date.parse('2026-11-03T00:00Z'))!;
        const region = await openSeriesMove(page, anchor.record_id, anchor.source_id);
        const input = region.getByLabel('New start');
        await input.fill('2026-11-03T15:30');
        const reviewDates = region.getByRole('button', { name: 'Review dates', exact: true });
        await reviewDates.click();

        const heading = region.getByRole('heading', { name: 'Reschedule this and following?' });
        await expect(heading).toBeFocused();
        const current = region.getByRole('region', { name: 'Current occurrence' });
        const proposed = region.getByRole('region', { name: 'Proposed occurrence' });
        await expect(current).toContainText(/Monday.*Nov 2.*4:00/);
        await expect(proposed).toContainText(/Tuesday.*Nov 3.*3:30/);
        const apply = region.getByRole('button', { name: 'Reschedule 12 occurrences', exact: true });
        const keep = region.getByRole('button', { name: 'Keep event', exact: true });
        const editDates = region.getByRole('button', { name: 'Change date or time', exact: true });
        const eventName = region.getByRole('heading', { name: 'Weekly planning', exact: true });
        for (const content of [eventName, current, proposed, region.getByText(/Proposed starts Nov 3.*Jan 19/), apply, keep, editDates]) {
          await expect(content).toBeInViewport({ ratio: 1 });
        }
        const dates = region.getByRole('list', { name: 'New dates', includeHidden: true });
        await expect(dates).toBeHidden();
        await region.getByText('All 12 proposed dates', { exact: true }).click();
        const items = dates.getByRole('listitem');
        await expect(items).toHaveCount(12);
        const last = items.last();
        await expect(last).toContainText(/Jan 19.*3:30/);
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport({ ratio: 1 });
        expect(await dates.evaluate(node => node.scrollTop)).toBe(0);
        expect(f.records()).toEqual(original);

        await editDates.click();
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('2026-11-03T15:30');
        await input.fill('2026-11-03T14:30');
        await reviewDates.click();
        await expect(proposed).toContainText(/Tuesday.*Nov 3.*2:30/);
        await expect(dates).toBeHidden();
        await keep.click();
        await expect(region).toHaveCount(0);
        await expect(page.locator('.calendar-event [data-calendar-event-focus="more"]')).toBeFocused();
        expect(f.records()).toEqual(original);
      } finally { await f.dispose(); }
    });
  });
}

test('keeps a duplicate on Cancel with its exact duration and original-event return intact', async ({ page }) => {
  const f = await boot(page);
  try {
    const original = await f.seed({ end_at: Date.parse('2026-10-28T17:15:15.123Z') }), before = f.get(original.snapshot.event.source_id);
    const href = serializeSourceRecordAddress({ tab: 'calendar', collectionSlug: 'work', recordId: original.snapshot.record.record_id });
    await go(page, href); await page.locator('.calendar-event').getByRole('button', { name: 'Duplicate event', exact: true }).click();
    const editor = form(page, 'Duplicate event'); await editor.getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00');
    await expect(editor.getByLabel('Ends', { exact: true })).toHaveValue('2026-11-02T10:15:15.123');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click(); await later(page).click(); await expect(editor).toHaveCount(0);
    const kept = (await stored(page))[0]!; expect(kept.values.duplicate?.context.recordId).toBe(original.snapshot.record.record_id);
    await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor.getByLabel('Ends', { exact: true })).toHaveValue('2026-11-02T10:15:15.123'); expect(f.requests).toEqual([]);
    await editor.getByRole('button', { name: 'Create event', exact: true }).click(); await expect(editor).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Back to original event', exact: true })).toHaveAttribute('href', href);
    expect(f.get(original.snapshot.event.source_id)).toEqual(before); expect(f.requests[0]?.creation_id).toBe(kept.values.creationId); expect(f.providerCalls()).toBe(2);
  } finally { await f.dispose(); }
});

test('keeps an email event on Cancel and resumes with its source link and exact return', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z')); const f = await installMailCalendarEventFixture(page);
  try {
    const href = serializeSourceRecordAddress(f.source()); await go(page, href);
    await openMailActions(page); await page.locator('.data-mail-message').getByRole('button', { name: 'Create event', exact: true }).click();
    const editor = form(page, 'Event from email'); await editor.getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00'); await editor.getByLabel('Ends', { exact: true }).fill('2026-11-02T10:00');
    const notes = await editor.getByLabel('Notes (optional)', { exact: true }).inputValue();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click(); await later(page).click(); await expect(editor).toHaveCount(0);
    await expect(page.locator('.data-mail-message')).toBeVisible(); expect(new URL(page.url()).hash).toBe(href);
    await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor.getByLabel('Notes (optional)', { exact: true })).toHaveValue(notes); await expect(editor.getByRole('link', { name: f.message().subject, exact: true })).toHaveAttribute('href', href);
    expect(f.requests).toEqual([]); await editor.getByRole('button', { name: 'Create event', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Back to email', exact: true })).toHaveAttribute('href', href); expect(f.writes).toEqual([]); expect(f.requests[0]?.description).toBe(notes);
  } finally { await f.dispose(); }
});

test('keeps time for a task on Cancel and resumes without changing the task or its return', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-31T12:00Z')); const f = await installTaskCalendarFixture(page);
  try {
    const before = f.task.task(); await go(page, '#data/task/task-one');
    await page.locator('.work-entity-task-reader').getByRole('button', { name: 'Schedule time', exact: true }).click();
    const editor = form(page, 'Time for task'); await editor.getByLabel('Starts', { exact: true }).fill('2026-11-02T09:00'); await editor.getByLabel('Ends', { exact: true }).fill('2026-11-02T10:00');
    const notes = await editor.getByLabel('Notes (optional)', { exact: true }).inputValue();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click(); await later(page).click(); await expect(editor).toHaveCount(0);
    await expect(page.locator('.work-entity-task-reader')).toBeVisible(); expect(new URL(page.url()).hash).toBe('#data/task/task-one');
    await returnToCalendar(page); await recovery(page).getByRole('button', { name: 'Resume draft', exact: true }).click();
    await expect(editor.getByLabel('Notes (optional)', { exact: true })).toHaveValue(notes); expect(f.calendar.requests).toEqual([]);
    await editor.getByRole('button', { name: 'Create event', exact: true }).click();
    await page.getByRole('link', { name: 'Back to task', exact: true }).click(); await expect(page.locator('.work-entity-task-reader')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#data/task/task-one'); expect(f.task.task()).toEqual(before); expect(f.task.writes).toEqual([]); expect(f.calendar.requests[0]?.description).toBe(notes);
  } finally { await f.dispose(); }
});
