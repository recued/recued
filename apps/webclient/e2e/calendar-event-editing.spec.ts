import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickActionGlyph } from './helpers/action-glyph.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCalendarEventFixture, type CalendarEventFixtureMode } from './helpers/calendar-event-fixture.js';
import { installSearchEverywhereFixture } from './helpers/search-everywhere-fixture.js';

installFullAppHooks();
// The browser is away from the event's zone: every edit must still use LA.
test.use({ timezoneId: 'Asia/Tokyo' });
const field = (page: Page, name: string) => page.locator(`[data-calendar-event-field="${name}"]`);
const refreshCalendar = async (agenda: Locator) => {
  const more = agenda.getByRole('button', { name: 'More calendar actions', exact: true });
  await more.click();
  await agenda.getByRole('button', { name: 'Refresh', exact: true }).click();
  await more.press('Escape');
};
const boot = async (page: Page, mode: CalendarEventFixtureMode = 'timed') => {
  await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
  await installCalendarEventFixture(page, mode);
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/calendar'));
  await page.locator('[data-collection-record]').first().click();
  await expect(page.locator('.calendar-event')).toContainText(mode === 'all-day' ? 'All day' : 'America/Los_Angeles');
};

test('creates a calendar reminder and reopens the exact event after its start moves', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'event-reminder');
  await page.locator('.calendar-event-more summary').click();
  await page.getByRole('button', { name: 'Remind me before', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Remind me before this event' });
  const message = editor.getByRole('textbox', { name: 'Reminder', exact: true });
  await expect(message).toBeFocused();
  await message.fill('Review the proposal');
  await editor.getByRole('spinbutton', { name: 'Minutes before the event' }).fill('60');
  await editor.getByRole('button', { name: 'Set reminder', exact: true }).click();
  await page.getByRole('link', { name: 'Open reminder', exact: true }).click();
  const linked = page.getByRole('region', { name: 'Linked event', exact: true });
  await expect(linked.getByText('1 hour before the event', { exact: true })).toBeVisible();
  await expect(page.getByText('Review the proposal', { exact: true })).toBeVisible();
  await linked.getByRole('button', { name: 'Open calendar event', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customer planning', exact: true })).toBeVisible();

  await page.evaluate(() => {
    window.__calendarEvent.moveSavedEvent(Date.parse('2026-10-28T18:00:12.345Z'));
    window.__app.setHash('#today');
  });
  const reminder = page.locator('[data-today-reminder-row="rem-calendar-fixture"]');
  await expect(reminder.locator('time')).toHaveAttribute('datetime', '2026-10-28T17:00:12.345Z');
  await expect(reminder.getByRole('link', { name: 'Review the proposal' })).toHaveAttribute('href', '#data/reminder/rem-calendar-fixture');
  await reminder.getByRole('button', { name: 'Open calendar event', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customer planning', exact: true })).toBeVisible();
});

test('reschedules only the opened Google occurrence and checks a lost save reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'editable-google-occurrence');
  await page.getByRole('button', { name: 'Edit this occurrence', exact: true }).click();
  const editor = page.locator('.calendar-event-editor');
  await expect(editor.getByText('This occurrence', { exact: true })).toBeVisible();
  await expect(editor.getByText('Google will be asked to notify existing guests, unless only the alert changes.', { exact: true })).toBeVisible();
  await field(page, 'start').fill('2026-10-29T09:00');
  await field(page, 'end').fill('2026-10-29T10:00');
  const start_at = Date.parse('2026-10-29T16:00:00Z');
  const end_at = Date.parse('2026-10-29T17:00:00Z');
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.requests.at(-1))).toMatchObject({
    start_at, end_at, exclude: { slug: 'work', source_id: 'event-1', expected_incarnation: 'local-calendar-1' },
  });
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  const save = editor.getByRole('button', { name: 'Save this occurrence', exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(editor.getByText('Google will be asked to notify existing guests, unless only the alert changes.', { exact: true })).toBeInViewport();
  await save.click();
  await editor.getByRole('button', { name: 'Check saved event', exact: true }).click();
  await expect(page.locator('.calendar-event-notice')).toHaveText('Your changes are saved.');
  await expect(page.getByRole('button', { name: 'Edit this occurrence', exact: true })).toBeVisible();
  const writes = await page.evaluate(() => window.__calendarEvent.writes);
  expect(writes).toEqual([{ slug: 'work', source_id: 'event-1', scope: 'occurrence', expected_version: 'v1',
    expected_incarnation: 'local-calendar-1', patch: { start_at, end_at } }]);
});

test('reviews and cancels one Google occurrence and checks a lost reply without repeating the cancellation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'cancellable-google-occurrence');
  const openReview = async () => {
    await page.locator('.calendar-event-more summary').click();
    // The menu is as wide as its labels, not as the button that opens it.
    expect(await page.locator('.calendar-event-more > div button').evaluateAll(
      buttons => buttons.filter(button => button.scrollWidth > button.clientWidth).map(button => button.textContent))).toEqual([]);
    await clickActionGlyph(page, page.getByRole('button', { name: 'Cancel this occurrence', exact: true }));
    return page.getByRole('region', { name: 'Cancel this occurrence', exact: true });
  };
  let review = await openReview();
  await expect(review).toContainText('Customer planning');
  await expect(review).toContainText(/Oct 28, 2026/);
  await expect(review).toContainText('America/Los_Angeles');
  await expect(review).toContainText('Google will be asked to notify guests of this cancellation.');
  const keep = review.getByRole('button', { name: 'Keep occurrence', exact: true });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(review).toHaveCount(0);
  expect(await page.evaluate(() => window.__calendarEvent.deletes)).toEqual([]);

  review = await openReview();
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await clickActionGlyph(page, review.getByRole('button', { name: 'Cancel this occurrence', exact: true }));
  const check = review.getByRole('button', { name: 'Check cancellation', exact: true });
  await expect(check).toBeFocused();
  await expect(review.getByRole('button', { name: 'Cancel this occurrence', exact: true })).toHaveCount(0);
  await clickActionGlyph(page, check);
  const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
  await expect(page.locator('[data-calendar-deletion-notice]')).toHaveText('Occurrence cancelled.');
  await expect(agenda.getByRole('button', { name: /Customer planning/ })).toHaveCount(0);
  await agenda.getByRole('button', { name: 'Next week', exact: true }).click();
  await expect(agenda.getByRole('button', { name: /Next customer planning/ })).toBeVisible();
  const target = { slug: 'work', source_id: 'event-1', expected_incarnation: 'local-calendar-1',
    occurrence: { calendar_id: 'work', series_id: 'weekly-planning' } };
  expect(await page.evaluate(() => window.__calendarEvent.deletes)).toEqual([{ ...target, expected_version: 'v1' }]);
  expect(await page.evaluate(() => window.__calendarEvent.deletionChecks)).toEqual([target]);
});

test('keeps the desktop edit and recovery actions visible through a resize and a lost save reply', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page, 'editable-google');
  await page.getByRole('button', { name: 'Edit event', exact: true }).press('Enter');
  const editor = page.locator('.calendar-event-editor');
  const footer = editor.locator('.calendar-event-edit-footer');
  const save = footer.getByRole('button', { name: 'Save changes', exact: true });
  const cancel = footer.getByRole('button', { name: 'Cancel', exact: true });
  const description = field(page, 'description');
  await expect(save).toBeInViewport({ ratio: 0.95 });
  await expect(cancel).toBeInViewport({ ratio: 0.95 });
  await expect(editor.getByText('Google is asked to notify existing guests, unless only the alert changes.', { exact: false }))
    .toBeInViewport({ ratio: 0.95 });
  await field(page, 'location').fill('Room 7');
  await description.fill('Bring the revised delivery plan.');
  await description.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(10, 17));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(description).toBeFocused();
  await expect(description).toHaveValue('Bring the revised delivery plan.');
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(description).toBeFocused();
  expect(await description.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([10, 17]);
  await expect(field(page, 'location')).toHaveValue('Room 7');
  await expect.poll(() => description.evaluate(el => {
    const bar = el.closest('.calendar-event-editor')!.querySelector('.calendar-event-edit-footer')!.getBoundingClientRect();
    const host = el.closest('[data-recued-webclient-content]')!.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return bounds.top >= host.top && bounds.bottom <= bar.top;
  })).toBe(true);
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  const check = footer.getByRole('button', { name: 'Check saved event', exact: true });
  await expect(check).toBeFocused();
  await expect(check).toBeInViewport({ ratio: 0.95 });
  await expect(save).toBeDisabled();
  await expect(description).toHaveValue('Bring the revised delivery plan.');
  await check.click();
  await expect(page.locator('.calendar-event-notice')).toHaveText('Your changes are saved.');
  const writes = await page.evaluate(() => window.__calendarEvent.writes);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ patch: { location: 'Room 7', description: 'Bring the revised delivery plan.' } });
});

test('previews overlaps while editing without replacing the focused time input or blocking Save', async ({ page }, testInfo) => {
  await boot(page);
  await page.evaluate(() => { window.__calendarOverlap.holdNext(); window.__calendarOverlap.partial(true); window.__calendarOverlap.dense(true); });
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Other events at this time', exact: true });
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.pending())).toBe(true);
  const time = field(page, 'end');
  await time.focus();
  const inputHandle = await time.elementHandle();
  await page.evaluate(() => window.__calendarOverlap.release());
  await expect(preview).toContainText('Design review');
  await expect(preview).toContainText('Design · Work');
  await expect(preview).toContainText('out of date');
  await expect(preview).toContainText('preview is incomplete');
  await expect(preview).toContainText('America/Los_Angeles');
  await expect(preview.locator('.calendar-overlap-events > li:visible')).toHaveCount(3);
  await expect(preview.getByText('Design review 12', { exact: true })).toBeHidden();
  await expect(time).toBeFocused();
  expect(await inputHandle!.evaluate(node => node.isConnected)).toBe(true);
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
  const request = await page.evaluate(() => window.__calendarOverlap.requests[0]);
  expect(request?.exclude).toEqual({ slug: 'local', source_id: 'event-1', expected_incarnation: 'local-calendar-1' });
  expect(request?.start_at).toBe(Date.parse('2026-10-28T16:00:12.345Z'));
  await page.locator('.calendar-event-editor').screenshot({ path: testInfo.outputPath('overlap-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('.calendar-event-editor').screenshot({ path: testInfo.outputPath('overlap-phone-dark.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await preview.getByText('Show 9 more saved events', { exact: true }).click();
  await expect(preview.locator('.calendar-overlap-events > li:visible')).toHaveCount(12);
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
});

test('saves a pointer click when overlap results arrive before the pointer is released', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__calendarOverlap.holdNext());
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await field(page, 'summary').fill('Save during overlap check');
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.pending())).toBe(true);
  await page.evaluate(() => window.__calendarEvent.holdNextSave());
  const save = page.getByRole('button', { name: 'Save changes', exact: true });
  await save.scrollIntoViewIfNeeded();
  const bounds = await save.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.__calendarOverlap.release());
  await expect(page.getByRole('region', { name: 'Other events at this time', exact: true })).toContainText('Design review');
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(1);
  await page.evaluate(() => window.__calendarEvent.releaseSave());
  await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeVisible();
});

test('retires old overlap results and permits saving when an advisory read fails', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__calendarOverlap.holdNext());
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.pending())).toBe(true);
  await field(page, 'end').fill('2026-10-28T08:00');
  const preview = page.getByRole('region', { name: 'Other events at this time', exact: true });
  await expect(preview).toContainText('Choose valid times');
  await page.evaluate(() => window.__calendarOverlap.release());
  await expect(preview).not.toContainText('Design review');
  await page.evaluate(() => window.__calendarOverlap.fail(true));
  await field(page, 'end').fill('2026-10-28T10:30');
  await expect(preview).toContainText('could not be checked');
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
  await page.evaluate(() => window.__calendarOverlap.fail(false));
  await preview.getByRole('button', { name: 'Retry check', exact: true }).click();
  await expect(preview).toContainText('Design review');
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(0);
});

test('checks a new event on the agenda time zone and keeps creation available during the check', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const form = page.getByRole('region', { name: 'New event', exact: true });
  await form.getByLabel('Starts', { exact: true }).fill('2026-10-29T01:00');
  await page.evaluate(() => window.__calendarOverlap.holdNext());
  await form.getByLabel('Ends', { exact: true }).fill('2026-10-29T02:00');
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.pending())).toBe(true);
  await expect(form.getByRole('button', { name: 'Create event', exact: true })).toBeEnabled();
  await form.getByLabel('Title', { exact: true }).fill('New planning');
  await page.evaluate(() => window.__calendarOverlap.release());
  const preview = form.getByRole('region', { name: 'Other events at this time', exact: true });
  await expect(preview).toContainText('Design review');
  await expect(preview).toContainText('Asia/Tokyo');
  const request = await page.evaluate(() => window.__calendarOverlap.requests.at(-1));
  expect(request?.exclude).toBeUndefined();
  expect(request?.start_at).toBe(Date.parse('2026-10-28T16:00:00Z'));
});

test.describe('Repeated-hour creation', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
test('requires an explicit repeated-hour choice in a new event before checking that interval', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const form = page.getByRole('region', { name: 'New event', exact: true });
  await form.getByLabel('Ends', { exact: true }).fill('2026-11-01T03:00');
  const start = form.getByLabel('Starts', { exact: true });
  await start.fill('2026-11-01T01:30');
  const handle = await start.elementHandle();
  const preview = form.getByRole('region', { name: 'Other events at this time', exact: true });
  await expect(preview).toContainText('Choose valid times');
  await expect(form.getByLabel('Which start time?', { exact: true })).toBeVisible();
  expect(await handle!.evaluate(node => node.isConnected)).toBe(true);
  await form.getByLabel('Which start time?', { exact: true }).selectOption(String(Date.parse('2026-11-01T09:30:00Z')));
  await expect(preview).toContainText('No overlapping saved events found');
  const request = await page.evaluate(() => window.__calendarOverlap.requests.at(-1));
  expect(request?.start_at).toBe(Date.parse('2026-11-01T09:30:00Z'));
  expect(request?.timezone).toBe('America/Los_Angeles');
});
});

test('edits a permitted Google event in its original calendar without creating or moving it', async ({ page }, testInfo) => {
  await boot(page, 'editable-google');
  const original = await page.evaluate(() => window.__calendarEvent.saved());
  await clickActionGlyph(page, page.getByRole('button', { name: 'Edit event', exact: true }));
  await expect(page.locator('.calendar-event-editor')).toContainText('Google is asked to notify existing guests');
  await field(page, 'summary').fill('Updated customer planning');
  await field(page, 'location').fill('Room 5');
  await field(page, 'end').fill('2026-10-28T11:00');
  await page.locator('.calendar-event').screenshot({ path: testInfo.outputPath('remote-edit-desktop.png') });
  await clickActionGlyph(page, page.getByRole('button', { name: 'Save changes', exact: true }));
  await expect(page.locator('.calendar-event')).toContainText('Event saved.');
  const writes = await page.evaluate(() => window.__calendarEvent.writes);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ slug: 'work', source_id: original.event.source_id,
    patch: { summary: 'Updated customer planning', location: 'Room 5', end_at: Date.parse('2026-10-28T18:00:00Z') } });
  const saved = await page.evaluate(() => window.__calendarEvent.saved());
  expect(saved.event.calendar_id).toBe(original.event.calendar_id); expect(saved.event.source_id).toBe(original.event.source_id);
  expect(saved.event.description).toBe(original.event.description);
  expect(await page.evaluate(() => window.__calendarEvent.creates.length)).toBe(0);
});

test('keeps Outlook rich notes read-only on a phone and confirms an interrupted save from a live read', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'editable-outlook');
  const original = await page.evaluate(() => window.__calendarEvent.saved());
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await expect(field(page, 'description')).toHaveJSProperty('readOnly', true);
  await field(page, 'summary').fill('Planning for Friday');
  await page.locator('.calendar-event').screenshot({ path: testInfo.outputPath('remote-edit-phone.png') });
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Check saved event', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(false));
  await page.getByRole('button', { name: 'Check saved event', exact: true }).click();
  await expect(field(page, 'summary')).toHaveValue('Planning for Friday');
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(true));
  await page.getByRole('button', { name: 'Check saved event', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('Your changes are saved.');
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(1);
  const saved = await page.evaluate(() => window.__calendarEvent.saved());
  expect(saved.event.description).toBe(original.event.description); expect(saved.event.calendar_id).toBe(original.event.calendar_id);
});

test('creates an event in the chosen connected calendar and returns to its agenda date', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
  await installCalendarEventFixture(page, 'timed', true);
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/calendar'));
  await page.getByRole('searchbox', { name: 'Search this week', exact: true }).fill('Customer');
  await expect(page.locator('#calendar-search-status')).toHaveText('1 matching saved event in this week.');
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const form = page.getByRole('region', { name: 'New event', exact: true });
  await expect(form.getByLabel('Title', { exact: true })).toBeFocused();
  await form.getByLabel('Calendar', { exact: true }).selectOption(JSON.stringify(['work', 'work']));
  await form.getByLabel('Title', { exact: true }).fill('Project planning');
  await form.getByLabel('Starts', { exact: true }).fill('2026-11-05T16:00');
  await form.getByLabel('Ends', { exact: true }).fill('2026-11-05T17:00');
  await form.getByLabel('Location (optional)', { exact: true }).fill('Room 4');
  await form.getByLabel('Notes (optional)', { exact: true }).fill('Review the release scope.');
  const guestSearch = form.getByLabel('Add guests', { exact: true });
  const composition = await guestSearch.evaluate((node: HTMLInputElement) => {
    node.focus();
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    node.value = 'Ad';
    node.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'Ad', isComposing: true, inputType: 'insertCompositionText' }));
    const permitted = node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: true, keyCode: 229 }));
    return { connected: node.isConnected, permitted };
  });
  expect(composition).toEqual({ connected: true, permitted: true });
  await guestSearch.evaluate((node: HTMLInputElement) => {
    node.value = 'Ada';
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'Ada' }));
  });
  await form.getByRole('button', { name: 'Add Ada Lovelace · ada@example.com', exact: true }).click();
  await form.getByLabel('Add guests', { exact: true }).fill('Guest@Example.com');
  await form.getByLabel('Add guests', { exact: true }).press('Enter');
  await expect(form.getByRole('button', { name: 'Remove guest@example.com', exact: true })).toBeVisible();
  await form.getByLabel('Add guests', { exact: true }).fill('Ada');
  await form.getByRole('button', { name: 'Remove Ada Lovelace', exact: true }).click();
  await form.getByRole('button', { name: 'Add Ada Lovelace · ada@example.com', exact: true }).click();
  expect(await page.evaluate(() => window.__calendarEvent.creates)).toHaveLength(0);
  await form.getByLabel('Calendar', { exact: true }).selectOption(JSON.stringify(['local', 'local']));
  await expect(form.getByLabel('Add guests', { exact: true })).toHaveCount(0);
  await form.getByRole('button', { name: 'Create and send invitations', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Choose a calendar that can send invitations');
  expect(await page.evaluate(() => window.__calendarEvent.creates)).toHaveLength(0);
  await form.getByLabel('Calendar', { exact: true }).selectOption(JSON.stringify(['work', 'work']));
  await expect(form.getByRole('button', { name: 'Remove Ada Lovelace', exact: true })).toBeVisible();
  await form.getByRole('region', { name: 'Event guests', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('new-event-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await form.getByRole('button', { name: 'Create and send invitations', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('new-event-guests-phone.png') });
  await clickActionGlyph(page, form.getByRole('button', { name: 'Create and send invitations', exact: true }));
  await expect(page.locator('.calendar-event')).toContainText('Project planning');
  await expect(page.locator('.calendar-event').getByRole('region', { name: 'Event guests' })).toContainText('ada@example.com');
  await expect(page.locator('.calendar-event').getByRole('region', { name: 'Event guests' })).toContainText('guest@example.com');
  await page.screenshot({ path: testInfo.outputPath('created-meeting-phone.png') });
  expect(await page.evaluate(() => window.__calendarEvent.creates[0])).toMatchObject({ slug: 'work', calendar_id: 'work',
    expected_incarnation: 'work-calendar-1', summary: 'Project planning', location: 'Room 4', description: 'Review the release scope.',
    send_invitations: true, guests: [{ email: 'guest@example.com' }, { email: 'ada@example.com', display_name: 'Ada Lovelace' }],
    start_at: Date.parse('2026-11-05T07:00:00Z'), end_at: Date.parse('2026-11-05T08:00:00Z'), timezone: 'Asia/Tokyo', is_all_day: false });
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.getByLabel('Agenda start date')).toHaveValue('2026-11-05');
  await expect(page.getByRole('searchbox', { name: 'Search this week', exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: /Project planning/ })).toBeVisible();
});

test('keeps a phone event draft through navigation and recovers a lost all-day save without a second event', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
  await installCalendarEventFixture(page);
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/calendar'));
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const form = page.getByRole('region', { name: 'New event', exact: true });
  await form.getByLabel('Title', { exact: true }).fill('Conference');
  await expect(form.getByLabel('Add guests', { exact: true })).toHaveCount(0);
  await form.getByLabel('All day', { exact: true }).check();
  await form.getByLabel('First day', { exact: true }).fill('2026-10-31');
  await form.getByLabel('Last day (inclusive)', { exact: true }).fill('2026-11-02');
  await page.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('task');
  await expect(form.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await form.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Conference');
  await form.screenshot({ path: testInfo.outputPath('new-event-phone.png') });
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await form.getByRole('button', { name: 'Create event', exact: true }).click();
  await expect(form.getByRole('button', { name: 'Check save', exact: true })).toBeFocused();
  await expect(form.getByLabel('Title', { exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'Check save', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('Conference');
  const requests = await page.evaluate(() => window.__calendarEvent.creates);
  expect(requests).toHaveLength(2); expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({ is_all_day: true, start_at: Date.parse('2026-10-31T00:00:00Z'), end_at: Date.parse('2026-11-03T00:00:00Z') });
  expect(await page.evaluate(() => window.__calendarEvent.createdCount())).toBe(1);
});

test('responds to a remote invitation once and checks a lost reply without resending', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page, 'invitation');
  const invitation = page.getByRole('region', { name: 'Invitation response' });
  const heading = page.getByRole('heading', { name: 'Customer planning', exact: true });
  const accept = invitation.getByRole('button', { name: 'Accept', exact: true });
  await expect(invitation).toContainText('Customer host <host@example.com>');
  await expect(invitation).toContainText('Awaiting response');
  await expect(invitation.getByRole('button', { name: 'Propose a new time' })).toHaveCount(0);
  await expect(page.locator('.calendar-event-description')).toBeInViewport({ ratio: 0.95 });
  await expect(accept).toBeInViewport({ ratio: 0.95 });
  await expect(invitation.getByRole('button', { name: 'Maybe', exact: true })).toBeInViewport({ ratio: 0.95 });
  await expect(invitation.getByRole('button', { name: 'Decline', exact: true })).toBeInViewport({ ratio: 0.95 });
  await page.evaluate(() => window.__calendarOverlap.fail(true));
  await accept.press('Enter');
  const review = page.getByRole('dialog', { name: 'Review before accepting', exact: true });
  await expect(review.getByRole('status')).toHaveText('Could not read calendar data.');
  await expect(review.getByRole('button', { name: 'Accept anyway', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(0);
  await page.evaluate(() => window.__calendarOverlap.fail(false));
  await review.getByRole('button', { name: 'Retry check', exact: true }).click();
  const confirm = review.getByRole('button', { name: 'Accept invitation', exact: true });
  await expect(confirm).toBeEnabled();
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(0);
  await page.evaluate(() => window.__calendarEvent.holdNextSave());
  await confirm.click();
  await expect(invitation.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  await expect(invitation.getByRole('button', { name: 'Decline', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(1);
  await page.evaluate(() => window.__calendarEvent.releaseSave());
  await expect(accept).toHaveAttribute('aria-pressed', 'true');
  await expect(heading).toBeFocused();
  await expect(page.locator('.calendar-event')).toContainText('Response submitted');
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await invitation.getByRole('button', { name: 'Maybe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Check response', exact: true })).toBeFocused();
  await expect(invitation.getByRole('button', { name: 'Decline', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(false));
  await page.getByRole('button', { name: 'Check response', exact: true }).click();
  await expect(invitation).toContainText('Last synced response');
  await expect(invitation).toContainText('Showing the last synced details');
  await expect(page.getByRole('button', { name: 'Check response', exact: true })).toBeFocused();
  await expect(invitation.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(0);
  await expect(page.locator('.calendar-event')).not.toContainText('Your calendar currently shows');
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(true));
  await page.getByRole('button', { name: 'Check response', exact: true }).press('Enter');
  await expect(invitation.getByRole('button', { name: 'Maybe', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(heading).toBeFocused();
  await expect(page.locator('.calendar-event')).toContainText('No response was sent again');
  expect(await page.evaluate(() => window.__calendarEvent.responses.map(r => [r.slug, r.source_id, r.response])))
    .toEqual([['work', 'event-1', 'accepted'], ['work', 'event-1', 'tentative']]);
  await page.getByRole('button', { name: '← Back', exact: true }).press('Enter');
  await expect(page.locator('[data-collection-record="cal:work:event-1"]')).toBeFocused();
});

test('reviews an Outlook time proposal in the meeting’s zone and submits it once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await boot(page, 'outlook-proposal');
  const invitation = page.getByRole('region', { name: 'Invitation response' });
  const open = invitation.getByRole('button', { name: 'Propose a new time', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Propose a new time' });
  const start = dialog.getByLabel('Proposed start');
  await open.press('Enter');
  await expect(start).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(open).toBeFocused();
  expect(await page.evaluate(() => window.__calendarEvent.responses)).toHaveLength(0);

  await open.click();
  await expect(dialog).toContainText('from me@example.com to Customer host <host@example.com>');
  await expect(dialog).toContainText('Times use America/Los_Angeles');
  await dialog.getByRole('button', { name: 'Find a time', exact: true }).click();
  await dialog.getByRole('button', { name: 'Find times', exact: true }).click();
  const times = dialog.getByRole('region', { name: 'Suggested times' });
  await times.getByRole('button').first().click();
  await expect(start).toHaveValue('2026-10-28T10:15');
  await expect(dialog.getByRole('status')).toContainText('11:15 AM');
  await dialog.getByLabel('Note to organizer (optional)', { exact: true }).fill('Could we meet at 10:15?');
  expect(await page.evaluate(() => window.__calendarEvent.responses)).toHaveLength(0);
  const send = dialog.getByRole('button', { name: 'Send proposal', exact: true });
  await expect(send).toBeInViewport();
  await send.click();
  await expect(page.locator('.calendar-event')).toContainText('Time proposal submitted to Outlook.');
  expect(await page.evaluate(() => window.__calendarEvent.responses)).toEqual([{
    slug: 'work', source_id: 'event-1', expected_version: 'v1', expected_incarnation: 'local-calendar-1',
    response: 'propose_time', proposal: {
      start_at: Date.parse('2026-10-28T17:15:00Z'), end_at: Date.parse('2026-10-28T18:15:00Z'), note: 'Could we meet at 10:15?',
    },
  }]);
  expect(await page.evaluate(() => window.__calendarEvent.writes)).toHaveLength(0);
});

test('drops an invitation availability check when the event is closed', async ({ page }) => {
  await boot(page, 'invitation');
  await page.evaluate(() => window.__calendarOverlap.holdNext());
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__calendarOverlap.pending())).toBe(true);
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Invitation response' })).toHaveCount(0);
  await page.evaluate(() => window.__calendarOverlap.release());
  await page.locator('[data-collection-record]').first().click();
  await expect(page.getByRole('region', { name: 'Invitation response' })).toContainText('Awaiting response');
  await expect(page.getByRole('dialog', { name: 'Review before accepting', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(0);
});

test('checking a lost Outlook proposal reply does not infer delivery from Maybe or resend', async ({ page }) => {
  await boot(page, 'outlook-proposal');
  await page.getByRole('button', { name: 'Propose a new time', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Propose a new time' });
  await dialog.getByLabel('Proposed start').fill('2026-10-29T11:00');
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await dialog.getByRole('button', { name: 'Send proposal', exact: true }).click();
  await page.getByRole('button', { name: 'Check response', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('delivery of the earlier time proposal is unconfirmed');
  expect(await page.evaluate(() => window.__calendarEvent.responses)).toHaveLength(1);
});

test('keeps saved event details readable during an outage and refreshes before offering responses', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page, 'invitation');
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(false));
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record]').first().click();
  await expect(page.locator('.calendar-event')).toContainText('Customer planning');
  await expect(page.locator('.calendar-event')).toContainText('America/Los_Angeles');
  await expect(page.locator('.calendar-event')).toContainText('Last synced response');
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  const invitation = page.getByRole('region', { name: 'Invitation response' });
  const retry = invitation.getByRole('button', { name: 'Retry refresh', exact: true });
  await expect(invitation.getByRole('alert').getByText('Showing the last synced details.', { exact: false }))
    .toBeInViewport({ ratio: 0.95 });
  await expect(retry).toBeInViewport({ ratio: 0.95 });
  await page.evaluate(() => window.__calendarEvent.setReadAvailable(true));
  await retry.press('Enter');
  await expect(invitation.getByRole('button', { name: 'Refresh response', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeEnabled();
  await expect(page.locator('.calendar-event')).toContainText('Response refreshed from your calendar');
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(0);
});

test('keeps read-only invitations out of RSVP and confirms a provider-removed decline', async ({ page }) => {
  await boot(page, 'invitation');
  await page.evaluate(() => window.__calendarEvent.allowResponses(false));
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record]').first().click();
  await expect(page.locator('.calendar-event')).toContainText('This calendar is read-only.');
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  await page.evaluate(() => { window.__calendarEvent.allowResponses(true); window.__calendarEvent.removeOnDecline(); });
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record]').first().click();
  await page.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('Your calendar removed this event.');
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__calendarEvent.responses.length)).toBe(1);
});

test('removes an invitation it cannot answer without replying, the only action it offers', async ({ page }) => {
  await boot(page, 'invitation');
  // An invitation its calendar can remove without a reply but cannot answer.
  await page.evaluate(() => window.__calendarEvent.offerOnlyDeclineWithoutReply());
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record]').first().click();
  const invitation = page.getByRole('region', { name: 'Invitation response' });
  await expect(invitation).toContainText('Organizer notification could not be verified for this invitation.');
  for (const name of ['Accept', 'Maybe', 'Decline']) await expect(invitation.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(invitation).toContainText('the organizer is not told');
  await invitation.getByRole('button', { name: 'Remove without replying', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('Removed without replying. The organizer was not told.');
  expect(await page.evaluate(() => window.__calendarEvent.responses))
    .toEqual([expect.objectContaining({ response: 'declined', send_reply: false })]);
});

test('removes an Outlook invitation without replying; one that offers no such way shows none', async ({ page }) => {
  await boot(page, 'invitation');
  // An invitation that offers no quiet way (a Google organizer's): only the ordinary answers.
  await expect(page.getByRole('button', { name: 'Remove without replying', exact: true })).toHaveCount(0);
  await page.evaluate(() => window.__calendarEvent.offerDeclineWithoutReply());
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record]').first().click();
  const invitation = page.getByRole('region', { name: 'Invitation response' });
  await expect(invitation).toContainText('the organizer is not told');
  await invitation.getByRole('button', { name: 'Remove without replying', exact: true }).click();
  await expect(page.locator('.calendar-event')).toContainText('Removed without replying. The organizer was not told.');
  await expect(page.getByRole('button', { name: 'Remove without replying', exact: true })).toHaveCount(0);
  const responses = await page.evaluate(() => window.__calendarEvent.responses);
  expect(responses).toEqual([expect.objectContaining({ response: 'declined', send_reply: false })]);
});

test('edits a timed local event on its own clock, saves once, and returns to the updated list', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.calendar-event')).toContainText('1 hour');
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await expect(field(page, 'summary')).toBeFocused();
  await expect(field(page, 'start')).toHaveValue('2026-10-28T09:00');
  await expect(field(page, 'description')).toHaveValue('\nBring the launch agenda.');
  await field(page, 'summary').fill('Customer launch review');
  await field(page, 'location').fill(''); await field(page, 'description').fill('Updated agenda.');
  await field(page, 'end').fill('2026-10-28T11:30');
  await page.evaluate(() => window.__calendarEvent.holdNextSave());
  const save = page.getByRole('button', { name: 'Save changes', exact: true });
  await save.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-disabled', 'true');
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(1);
  await page.evaluate(() => window.__calendarEvent.releaseSave());
  await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeFocused();
  const request = await page.evaluate(() => window.__calendarEvent.writes[0]);
  expect(request).toMatchObject({ slug: 'local', source_id: 'event-1', expected_version: 'v1', expected_incarnation: 'local-calendar-1',
    patch: { summary: 'Customer launch review', description: 'Updated agenda.', location: '', end_at: Date.parse('2026-10-28T18:30:00Z') } });
  expect(request?.patch).not.toHaveProperty('start_at');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.locator('[data-collection-record]')).toContainText('Customer launch review');
  await page.locator('[data-collection-record]').first().click();
  await expect(page.locator('.calendar-event-description')).toHaveText('Updated agenda.');
});

test('edits an all-day range with an inclusive last day across the DST boundary', async ({ page }) => {
  await boot(page, 'all-day');
  await expect(page.locator('.calendar-event')).toContainText('3 days');
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await expect(field(page, 'start')).toHaveValue('2026-10-31');
  await expect(field(page, 'end')).toHaveValue('2026-11-02');
  await field(page, 'start').fill('2026-11-01'); await field(page, 'end').fill('2026-11-04');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__calendarEvent.writes[0]?.patch)).toEqual({
    start_at: Date.parse('2026-11-01T00:00:00Z'), end_at: Date.parse('2026-11-05T00:00:00Z'),
  });
  await expect(page.locator('.calendar-event')).toContainText('4 days');
});

test('preserves a failed draft and guards Back and collection navigation until it is discarded', async ({ page }) => {
  await boot(page); await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await field(page, 'summary').fill('Keep my draft'); await field(page, 'description').fill('Draft notes to keep.');
  await page.evaluate(() => window.__calendarEvent.holdNextSave());
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeFocused();
  await page.evaluate(() => window.__calendarEvent.releaseSave(true));
  await expect(page.getByRole('alert')).toContainText('interrupted');
  await expect(page.getByRole('button', { name: 'Check saved event', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await expect(field(page, 'summary')).toHaveValue('Keep my draft');
  page.once('dialog', dialog => { void dialog.dismiss(); });
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(field(page, 'summary')).toHaveValue('Keep my draft');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Discard changes', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Check saved event', exact: true })).toBeFocused();
  await expect(field(page, 'description')).toHaveValue('Draft notes to keep.');
  await page.locator('[data-recued-data-route-tab="task"]').click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(field(page, 'summary')).toHaveCount(0);
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(1);
});

test('keeps a stale draft until the owner reloads the newer saved event', async ({ page }) => {
  await boot(page); await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await field(page, 'summary').fill('My older draft');
  await page.evaluate(() => window.__calendarEvent.changeSavedTitle('A newer saved title'));
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('changed');
  await page.evaluate(() => window.__calendarEvent.holdNextRead());
  await page.getByRole('button', { name: 'Check saved event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking…', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__calendarEvent.readPending())).toBe(true);
  await page.evaluate(() => window.__calendarEvent.releaseRead());
  await expect(page.getByRole('alert')).toContainText('differs from your draft');
  await expect(page.getByRole('button', { name: 'Check saved event', exact: true })).toBeFocused();
  await expect(field(page, 'summary')).toHaveValue('My older draft');
  await page.getByRole('button', { name: 'Reload saved values', exact: true }).click();
  await page.evaluate(() => window.__calendarEvent.holdNextRead());
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__calendarEvent.readPending())).toBe(true);
  await page.evaluate(() => window.__calendarEvent.releaseRead(true));
  await expect(page.getByRole('alert')).toContainText('read was interrupted');
  await expect(page.getByRole('button', { name: 'Retry event details', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Retry event details', exact: true }).click();
  await expect(page.locator('[data-recued-collection-detail-heading]')).toHaveText('A newer saved title');
  await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await field(page, 'summary').fill('My new draft');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('[data-recued-collection-detail-heading]')).toHaveText('My new draft');
  expect(await page.evaluate(() => window.__calendarEvent.writes[1]?.expected_version)).toBe('v2');
});

test('confirms a save with a lost reply using a read and retains the original timed precision', async ({ page }) => {
  await boot(page); await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  await field(page, 'description').fill('Saved despite a lost reply.');
  await page.evaluate(() => window.__calendarEvent.loseNextReply());
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('responding');
  await expect(field(page, 'description')).toHaveValue('Saved despite a lost reply.');
  await page.getByRole('button', { name: 'Check saved event', exact: true }).click();
  await expect(page.locator('.calendar-event-notice')).toHaveText('Your changes are saved.');
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(1);
  const saved = await page.evaluate(() => window.__calendarEvent.saved());
  expect(saved.event.start_at).toBe(Date.parse('2026-10-28T16:00:12.345Z'));
  expect(saved.event.end_at).toBe(Date.parse('2026-10-28T17:00:12.345Z'));
});

test('shows precise connected event details and keeps its recipe reschedule action', async ({ page }) => {
  await boot(page, 'connected');
  await expect(page.locator('.calendar-event')).toContainText('Edit this event in its connected calendar');
  await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reschedule', exact: true })).toBeVisible();
});


test('requires a repeated-time reading while preserving the native date input being edited', async ({ page }) => {
  await boot(page); await page.getByRole('button', { name: 'Edit event', exact: true }).click();
  // Replacing this native input resets its active date/time segment.
  const editingStart = await field(page, 'start').elementHandle();
  await field(page, 'start').fill('2026-11-01T01:30');
  expect(await editingStart!.evaluate(node => node.isConnected)).toBe(true);
  await field(page, 'end').fill('2026-11-01T03:00');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Choose which repeated start time');
  expect(await page.evaluate(() => window.__calendarEvent.writes.length)).toBe(0);
  await field(page, 'startChoice').selectOption(String(Date.parse('2026-11-01T09:30:00Z')));
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__calendarEvent.writes[0]?.patch)).toEqual({
    start_at: Date.parse('2026-11-01T09:30:00Z'), end_at: Date.parse('2026-11-01T11:00:00Z'),
  });
});

test.describe('Seven-day agenda', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  const openAgenda = async (page: Page) => {
    await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
    await installCalendarEventFixture(page, 'timed', true);
    await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
    await page.waitForFunction(() => window.__app?.ready === true);
  };

  for (const mode of ['week', 'month'] as const) test(`broadens ${mode} search into Universal Search and keeps the calendar context on Back`, async ({ page }, testInfo) => {
    if (mode === 'month') await page.setViewportSize({ width: 390, height: 844 });
    await openAgenda(page); await installSearchEverywhereFixture(page); await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    if (mode === 'month') await agenda.getByRole('button', { name: 'Month', exact: true }).click();
    const search = agenda.getByRole('searchbox', { name: `Search this ${mode}`, exact: true });
    await expect(agenda.getByRole('button', { name: /^Search everywhere/ })).toHaveCount(0);
    await agenda.getByLabel(mode === 'month' ? 'Selected date' : 'Agenda start date', { exact: true }).fill('2026-10-25');
    await agenda.locator('summary').click(); await agenda.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    await search.fill('first fragment'); await search.fill('Customer');
    await expect(agenda.locator('#calendar-search-status')).toHaveText(`1 matching saved event in this ${mode}.`);
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls)).toEqual([]);
    if (mode === 'month') await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('calendar-search-everywhere-phone.png') });
    const action = agenda.getByRole('button', { name: 'Search everywhere for Customer', exact: true }); await action.focus(); await action.press('Enter');
    const global = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await expect(global).toHaveValue('Customer'); await expect(global).toBeFocused();
    await expect(page.locator('[data-search-record]')).toContainText('Global result for Customer');
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls.filter(call => call.method === 'collection.searchAll'))).toEqual([{ method: 'collection.searchAll', args: { query: 'Customer' } }]);
    await global.fill(''); await expect(page.getByRole('region', { name: 'Recent searches', exact: true }).locator('.rq-recent-run')).toHaveText(['Customer']);
    await page.goBack(); await expect(search).toHaveValue('Customer');
    await expect(agenda.getByLabel(mode === 'month' ? 'Selected date' : 'Agenda start date', { exact: true })).toHaveValue('2026-10-25');
    await agenda.locator('summary').click();
    await expect(agenda.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await expect(agenda.getByRole('button', { name: mode === 'month' ? 'Month' : 'Agenda', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.__calendarEvent.writes)).toEqual([]);
  });

  test('keeps an event draft when broader search is cancelled and fences its delayed reply after choosing to leave', async ({ page }) => {
    await openAgenda(page); await installSearchEverywhereFixture(page); await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await agenda.getByRole('searchbox', { name: 'Search this week', exact: true }).fill('Customer');
    await expect(agenda.locator('#calendar-search-status')).toHaveText('1 matching saved event in this week.');
    await agenda.getByRole('button', { name: 'New event', exact: true }).click();
    const form = page.getByRole('region', { name: 'New event', exact: true }); await form.getByLabel('Title', { exact: true }).fill('Keep this draft');
    const action = agenda.getByRole('button', { name: 'Search everywhere for Customer', exact: true }); await action.click();
    await expect(form.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls)).toEqual([]);
    await form.getByRole('button', { name: 'Keep editing', exact: true }).click(); await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Keep this draft');
    await page.evaluate(() => { window.__searchEverywhereFixture.holdNext = true; }); await action.click();
    await form.getByRole('button', { name: 'Discard draft', exact: true }).click();
    const global = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await expect(global).toHaveValue('Customer');
    await expect.poll(() => page.evaluate(() => window.__searchEverywhereFixture.pending)).toBe(true);
    await global.fill('Another request'); await expect(page.locator('[data-search-record]')).toContainText('Global result for Another request');
    await page.evaluate(() => window.__searchEverywhereFixture.release());
    await expect(global).toHaveValue('Another request'); await expect(page.locator('[data-search-record]')).toContainText('Global result for Another request');
    await global.fill(''); await expect(page.getByRole('region', { name: 'Recent searches', exact: true }).locator('.rq-recent-run')).toHaveText(['Another request', 'Customer']);
    expect(await page.evaluate(() => [window.__calendarEvent.creates.length, window.__calendarEvent.writes.length])).toEqual([0, 0]);
  });

  test('searches titles and locations literally, counts multi-day events once and clears without changing calendars', async ({ page }) => {
    await openAgenda(page); await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda.getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    const reads = await page.evaluate(() => window.__calendarAgenda.reads.length);
    const search = agenda.getByRole('searchbox', { name: 'Search this week', exact: true });
    const status = agenda.locator('#calendar-search-status');
    await search.fill('  CUSTOMER  '); await expect(status).toHaveText('1 matching saved event in this week.');
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    await expect(agenda.getByRole('button', { name: /Planning slot/ })).toHaveCount(0);
    await search.fill('meeting room 2'); await expect(status).toHaveText('1 matching saved event in this week.');
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    await search.fill('.*'); await expect(status).toHaveText('0 matching saved events in this week.');
    await expect(agenda).toContainText('No matching saved events in this week.');
    await search.fill('<img src=x>'); await expect(status).toHaveText('0 matching saved events in this week.');
    await expect(agenda.locator('img')).toHaveCount(0);
    await search.fill('Team retreat'); await expect(status).toHaveText('1 matching saved event in this week.');
    await expect(agenda.locator('.calendar-agenda-event').filter({ hasText: 'Team retreat' })).toHaveCount(3);
    await agenda.locator('summary').click(); await agenda.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    await clickActionGlyph(page, agenda.getByRole('button', { name: 'Clear search', exact: true }));
    await expect(search).toBeFocused(); await expect(search).toHaveValue('');
    await expect(agenda.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await expect(agenda.getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    expect(await page.evaluate(() => window.__calendarAgenda.reads.length)).toBe(reads);
    expect(await page.evaluate(() => window.__calendarEvent.writes)).toEqual([]);
  });

  test('keeps search selection and composing input intact when an asynchronous calendar read finishes', async ({ page }) => {
    await openAgenda(page); await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    const search = agenda.getByRole('searchbox', { name: 'Search this week', exact: true });
    const status = agenda.locator('#calendar-search-status');
    const holdRefresh = async () => {
      await page.evaluate(() => window.__calendarAgenda.holdNext('work'));
      await refreshCalendar(agenda);
      await expect.poll(() => page.evaluate(() => window.__calendarAgenda.pending())).toBe(true);
      await expect(status).toContainText('Results may be incomplete.');
      await search.focus();
    };
    await search.fill('Customer');
    await expect(status).toHaveText('1 matching saved event in this week.');
    await holdRefresh();
    await search.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(2, 6, 'backward');
      window.__calendarAgenda.release();
    });
    await expect(status).toHaveText('1 matching saved event in this week.');
    await expect(search).toBeFocused();
    expect(await search.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd, element.selectionDirection])).toEqual([2, 6, 'backward']);

    const previousAllDay = await page.evaluate(() => window.__calendarAgenda.reads.filter(read => read.slug === 'work' && read.allDay).length);
    await holdRefresh();
    const input = await search.elementHandle();
    await search.dispatchEvent('compositionstart', { data: 'planning' }); await search.fill('Customer planning');
    await page.evaluate(() => window.__calendarAgenda.release());
    await expect.poll(() => page.evaluate(() => window.__calendarAgenda.reads.filter(read => read.slug === 'work' && read.allDay).length)).toBeGreaterThan(previousAllDay);
    expect(await input!.evaluate(element => element.isConnected && element === document.activeElement)).toBe(true);
    await expect(search).toHaveValue('Customer planning');
    await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true }); await expect(search).toHaveValue('Customer planning');
    await search.dispatchEvent('compositionend', { data: 'planning' });
    await expect(agenda.locator('#calendar-search-status')).toHaveText('1 matching saved event in this week.');
    await expect(search).toBeFocused(); await search.press('Escape'); await expect(search).toHaveValue('');
    await expect(agenda.getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
  });

  test('retains search and calendar selection through event history and focuses search when an edit removes the match', async ({ page }) => {
    await openAgenda(page); await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    await agenda.locator('summary').click(); await agenda.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    const search = agenda.getByRole('searchbox', { name: 'Search this week', exact: true }); await search.fill('Customer');
    await expect(agenda.locator('#calendar-search-status')).toHaveText('1 matching saved event in this week.');
    const event = agenda.getByRole('button', { name: /Customer planning/ }); await event.click();
    await expect(page.locator('.calendar-event')).toBeVisible(); await page.goBack();
    await expect(search).toHaveValue('Customer'); await expect(event).toBeFocused();
    await expect(agenda.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await page.goForward(); await expect(page.locator('.calendar-event')).toBeVisible();
    await page.getByRole('button', { name: 'Edit event', exact: true }).click(); await field(page, 'summary').fill('Launch review');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(search).toHaveValue('Customer'); await expect(search).toBeFocused();
    await expect(agenda.locator('#calendar-search-status')).toHaveText('0 matching saved events in this week.');
    await agenda.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect(agenda.getByRole('button', { name: /Launch review/ })).toBeVisible();
    expect(await page.evaluate(() => window.__calendarEvent.writes)).toHaveLength(1);
  });

  test('browses a paged week, filters calendars and returns from editing to the same date and event', async ({ page, browserName }, testInfo) => {
    await page.setViewportSize({ width: 1536, height: 620 });
    await openAgenda(page);
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await page.getByRole('button', { name: 'Pin navigation', exact: true }).click();
    await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda.getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    await expect(agenda.getByRole('button', { name: /Team retreat/ })).toHaveCount(3);
    await expect(agenda.getByRole('region', { name: 'Saturday, October 31' })).toContainText('Overnight handover');
    await expect(agenda.getByRole('region', { name: 'Sunday, November 1' })).toContainText('Overnight handover');
    expect(await page.evaluate(() => window.__calendarAgenda.reads.some(read => read.offset === 100))).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('agenda-desktop.png') });

    const busyDay = agenda.getByRole('region', { name: 'Thursday, October 29', exact: true });
    const laterEvent = busyDay.getByRole('button', { name: /Planning slot 40\b/ });
    const nextEvent = busyDay.getByRole('button', { name: /Planning slot 41\b/ });
    const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await laterEvent.scrollIntoViewIfNeeded();
    await laterEvent.press(nextControl);
    await expect(nextEvent).toBeFocused();
    await expect(nextEvent).toBeInViewport();
    await expect(busyDay.getByRole('heading')).toBeInViewport();

    const nextWeek = agenda.getByRole('button', { name: 'Next week', exact: true });
    const startDate = agenda.getByLabel('Agenda start date', { exact: true });
    await nextWeek.press('Enter');
    await expect(agenda.getByRole('button', { name: /Remote planning/ })).toBeVisible();
    await expect(startDate).toHaveValue('2026-11-04');
    await expect(nextWeek).toBeFocused();
    await clickActionGlyph(page, agenda.getByRole('button', { name: 'Previous week', exact: true }));
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    await startDate.fill('2026-10-25');
    await expect(agenda.getByRole('button', { name: /Team retreat/ })).toHaveCount(1);
    await expect(startDate).toBeFocused();
    await agenda.locator('summary').click();
    await agenda.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    await agenda.getByRole('button', { name: /Customer planning/ }).click();
    await page.getByRole('button', { name: 'Edit event', exact: true }).click();
    await field(page, 'summary').fill('Customer launch review');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeFocused();
    await page.goBack();
    await expect(agenda.getByLabel('Agenda start date')).toHaveValue('2026-10-25');
    await expect(agenda.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await expect(agenda.getByRole('button', { name: /Customer launch review/ })).toBeFocused();

    // Leave room for the effective width of a 390px phone with a visible scrollbar.
    await page.setViewportSize({ width: 375, height: 620 });
    await agenda.getByRole('button', { name: 'Show all calendars', exact: true }).click();
    await agenda.locator('.calendar-agenda-sources summary').press('Enter');
    await startDate.fill('2026-10-29');
    await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
    await expect(busyDay.getByRole('button', { name: /Planning slot 1\b/ })).toBeInViewport({ ratio: 1 });
    await expect(busyDay.getByRole('button', { name: /Planning slot 2\b/ })).toBeInViewport({ ratio: 1 });
    await agenda.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(agenda.getByRole('button', { name: /Remote planning/ })).toBeVisible();
    await agenda.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(agenda.getByLabel('Agenda start date')).toHaveValue('2026-10-28');
    await expect(agenda.getByRole('button', { name: /Customer launch review/ })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('agenda-mobile.png') });
    await agenda.getByRole('button', { name: /Customer launch review/ }).click();
    await page.getByRole('button', { name: 'Edit event', exact: true }).click();
    await field(page, 'start').fill('2026-11-02T09:00');
    await field(page, 'end').fill('2026-11-02T10:00');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeFocused();
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await agenda.getByRole('button', { name: /Customer launch review/ }).click();
    await page.getByRole('button', { name: 'Edit event', exact: true }).click();
    await field(page, 'start').fill('2026-11-20T09:00');
    await field(page, 'end').fill('2026-11-20T10:00');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Edit event', exact: true })).toBeFocused();
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(agenda.getByLabel('Agenda start date')).toBeFocused();
    await expect(agenda.getByLabel('Agenda start date')).toBeInViewport();
    await expect(agenda.getByRole('button', { name: /Customer launch review/ })).toHaveCount(0);
  });

  test('shows ready calendars during a source failure, retries it and ignores an old date response', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await openAgenda(page);
    await page.evaluate(() => { window.__calendarAgenda.holdNext('work'); window.__app.setHash('#data/calendar'); });
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__calendarAgenda.pending())).toBe(true);
    await expect(agenda).not.toContainText('No saved events in this date range');
    const sources = agenda.locator('details[data-calendar-agenda-sources]');
    await sources.locator('summary').press('Enter');
    await page.evaluate(() => { window.__calendarAgenda.fail('work'); window.__calendarAgenda.release(); });
    await expect(agenda.getByRole('alert')).toContainText('unavailable');
    await expect(sources.getByRole('checkbox', { name: 'work', exact: true })).toBeInViewport({ ratio: 0.95 });
    await expect(agenda.getByText('Some calendars could not be loaded. Events shown may be incomplete.')).toBeInViewport({ ratio: 0.95 });
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toBeInViewport({ ratio: 0.95 });
    await page.evaluate(() => window.__calendarAgenda.fail(null));
    await page.evaluate(() => window.__calendarAgenda.holdNext('work'));
    const reload = agenda.getByRole('button', { name: 'Reload calendar', exact: true });
    await expect(reload).toBeInViewport({ ratio: 0.95 });
    const scroll = page.locator('[data-recued-webclient-content]');
    await reload.focus();
    const readingPosition = await scroll.evaluate(node => { node.scrollTop = 96; return node.scrollTop; });
    expect(readingPosition).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    const retry = agenda.getByRole('button', { name: 'Reloading…', exact: true });
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(readingPosition);
    await page.evaluate(() => window.__calendarAgenda.release());
    await expect(agenda.getByRole('alert')).toHaveCount(0);
    await expect(sources.getByRole('checkbox', { name: 'work', exact: true })).toBeFocused();
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(readingPosition);

    await page.evaluate(() => window.__calendarAgenda.holdNext('work'));
    await refreshCalendar(agenda);
    await expect.poll(() => page.evaluate(() => window.__calendarAgenda.pending())).toBe(true);
    await agenda.getByRole('button', { name: 'Next week', exact: true }).click();
    await expect(agenda.getByRole('button', { name: /Remote planning/ })).toBeVisible();
    await page.evaluate(() => window.__calendarAgenda.release());
    await expect(agenda.getByLabel('Agenda start date')).toHaveValue('2026-11-04');
    await expect(agenda.getByRole('button', { name: /Remote planning/ })).toHaveCount(1);
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toHaveCount(0);
  });
});

test.describe('Calendar month', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  const calendar = (page: Page) => page.getByRole('region', { name: 'Calendar agenda', exact: true });
  const cell = (page: Page, day: string) => page.locator(`[data-calendar-month-cell="${day}"]`);
  const date = (page: Page, day: string) => cell(page, day).locator('.calendar-month-date');
  const selected = (page: Page) => page.locator('[data-calendar-month-selection]');
  const openMonth = async (page: Page) => {
    await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
    await installCalendarEventFixture(page, 'timed', true);
    await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => window.__app.setHash('#data/calendar'));
    await calendar(page).getByRole('button', { name: 'Month', exact: true }).click();
    await expect(date(page, '2026-10-29')).toHaveAttribute('aria-label', /103 saved events$/);
  };

  test('searches the whole month on a phone, exposes matching-day counts and returns to the matching event', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await openMonth(page);
    const search = calendar(page).getByRole('searchbox', { name: 'Search this month', exact: true });
    await search.fill('Planning slot 103');
    await expect(calendar(page).locator('#calendar-search-status')).toHaveText('1 matching saved event in this month.');
    await expect(date(page, '2026-10-29')).toHaveAttribute('aria-label', /1 matching saved event$/);
    await expect(date(page, '2026-10-28')).toHaveAttribute('aria-pressed', 'true');
    const event = calendar(page).locator('.calendar-agenda-event').filter({ hasText: 'Planning slot 103' }); await expect(event).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('calendar-month-search-phone.png') });
    await date(page, '2026-10-29').click();
    await expect(calendar(page).locator('[data-calendar-agenda-focus="search-day:2026-10-29"]')).toBeFocused();
    await search.fill('Customer'); await expect(calendar(page).locator('#calendar-search-status')).toHaveText('1 matching saved event in this month.');
    await calendar(page).locator('summary').click(); await calendar(page).getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    const customer = calendar(page).locator('.calendar-agenda-event').filter({ hasText: 'Customer planning' }); await customer.click();
    await expect(page.locator('.calendar-event')).toBeVisible(); await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(search).toHaveValue('Customer'); await expect(customer).toBeFocused();
    await expect(calendar(page).getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await calendar(page).getByRole('button', { name: 'Clear search', exact: true }).click(); await expect(search).toBeFocused();
    await expect(selected(page)).toBeVisible(); await expect(date(page, '2026-10-29')).toHaveAttribute('aria-label', /103 saved events$/);
    expect(await page.evaluate(() => window.__calendarEvent.writes)).toEqual([]);
  });

  test('keeps partial-search counts honest, retains search across month navigation and ignores older range replies', async ({ page }) => {
    await openMonth(page); await page.evaluate(() => window.__calendarAgenda.fail('work'));
    await refreshCalendar(calendar(page)); await expect(calendar(page).getByRole('alert')).toContainText('unavailable');
    const search = calendar(page).getByRole('searchbox', { name: 'Search this month', exact: true }); await search.fill('Remote');
    await expect(calendar(page).locator('#calendar-search-status')).toContainText('0 matching saved events in this month so far. Results may be incomplete.');
    await expect(calendar(page)).not.toContainText('No matching saved events in this month.');
    await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click(); await expect(search).toHaveValue('Remote');
    await expect(calendar(page).locator('.calendar-agenda-range')).toHaveText('November 2026');
    await expect(calendar(page).getByRole('alert')).toContainText('unavailable');
    await page.evaluate(() => window.__calendarAgenda.fail(null)); await calendar(page).getByRole('button', { name: 'Reload calendar', exact: true }).click();
    await expect(calendar(page).locator('#calendar-search-status')).toHaveText('1 matching saved event in this month.');
    await expect(date(page, '2026-11-06')).toHaveAttribute('aria-label', /1 matching saved event$/);
    await page.evaluate(() => window.__calendarAgenda.holdNext('work')); await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__calendarAgenda.pending())).toBe(true); await search.fill('Customer');
    await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect(calendar(page).locator('.calendar-agenda-range')).toHaveText('January 2027');
    await page.evaluate(() => window.__calendarAgenda.release());
    await expect(search).toHaveValue('Customer'); await expect(calendar(page).locator('#calendar-search-status')).toHaveText('0 matching saved events in this month.');
    await expect(calendar(page).locator('.calendar-agenda-event')).toHaveCount(0);
  });

  test('pages a complete month, bounds dense-day previews and opens its full agenda without another read', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openMonth(page);
    await expect(calendar(page).locator('.calendar-agenda-range')).toHaveText('October 2026');
    await expect(page.locator('.calendar-month-date')).toHaveCount(31);
    await expect(cell(page, '2026-10-29').getByRole('button', { name: /Planning slot/ })).toHaveCount(3);
    await date(page, '2026-10-28').focus();
    await page.screenshot({ path: testInfo.outputPath('calendar-month-desktop.png'), fullPage: true });
    const reads = await page.evaluate(() => window.__calendarAgenda.reads);
    expect(reads.filter(read => read.slug === 'local' && !read.allDay && read.from === Date.parse('2026-10-01T07:00:00Z')).map(read => read.offset)).toEqual([0, 100]);
    expect(reads.some(read => read.allDay && read.from === Date.parse('2026-10-01T00:00:00Z') && read.before === Date.parse('2026-11-01T00:00:00Z'))).toBe(true);
    const content = page.locator('[data-recued-webclient-content]');
    const busyDate = date(page, '2026-10-29');
    await busyDate.scrollIntoViewIfNeeded();
    const position = await content.evaluate(node => node.scrollTop);
    await busyDate.click();
    await expect(busyDate).toBeFocused();
    await expect(selected(page).getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    expect(await content.evaluate(node => node.scrollTop)).toBe(position);
    await page.keyboard.press('ArrowLeft');
    await expect(date(page, '2026-10-28')).toBeFocused();
    await expect(selected(page).getByRole('button', { name: /Customer planning/ })).toHaveCount(1);
    expect(await content.evaluate(node => node.scrollTop)).toBe(position);
    await cell(page, '2026-10-29').getByRole('button', { name: /Show all saved events/ }).click();
    await expect(selected(page).getByRole('heading')).toBeFocused();
    await expect(selected(page).getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    expect(await page.evaluate(() => window.__calendarAgenda.reads.length)).toBe(reads.length);
    await selected(page).getByRole('button', { name: 'Back to month', exact: true }).click();
    await expect(date(page, '2026-10-29')).toBeFocused();
  });

  test('keeps all-day dates and overnight events correct across the November DST boundary', async ({ page }) => {
    await openMonth(page); await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect(date(page, '2026-11-01')).toHaveAttribute('aria-label', /2 saved events$/);
    await expect(date(page, '2026-11-02')).toHaveAttribute('aria-label', /1 saved event$/);
    await expect(date(page, '2026-11-03')).toHaveAttribute('aria-label', /0 saved events$/);
    await date(page, '2026-11-01').click();
    await expect(selected(page).getByRole('button', { name: /Team retreat/ })).toContainText('All day');
    await expect(selected(page).getByRole('button', { name: /Overnight handover/ })).toContainText('Continues');
    await date(page, '2026-11-03').click();
    await expect(selected(page)).toContainText('No saved events.');
    await expect(selected(page).getByRole('button', { name: /Team retreat/ })).toHaveCount(0);
    const reads = await page.evaluate(() => window.__calendarAgenda.reads);
    expect(reads.some(read => !read.allDay && read.from === Date.parse('2026-11-01T07:00:00Z') && read.before === Date.parse('2026-12-01T08:00:00Z'))).toBe(true);
  });

  test('supports keyboard month boundaries, leap days and Today on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await openMonth(page);
    await expect(cell(page, '2026-10-28').locator('.calendar-month-event')).not.toBeVisible();
    await date(page, '2026-10-28').focus();
    await page.screenshot({ path: testInfo.outputPath('calendar-month-phone.png'), fullPage: true });
    await date(page, '2026-10-31').focus(); await page.keyboard.press('ArrowRight');
    await expect(date(page, '2026-11-01')).toBeFocused(); await expect(date(page, '2026-11-01')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowDown'); await expect(date(page, '2026-11-08')).toBeFocused();
    await page.keyboard.press('PageUp'); await expect(date(page, '2026-10-08')).toBeFocused();
    await calendar(page).getByLabel('Selected date', { exact: true }).fill('2028-02-29');
    await expect(page.locator('.calendar-month-date')).toHaveCount(29);
    await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect(calendar(page).getByLabel('Selected date', { exact: true })).toHaveValue('2028-03-29');
    await calendar(page).getByRole('button', { name: 'Today', exact: true }).click();
    await expect(calendar(page).getByLabel('Selected date', { exact: true })).toHaveValue('2026-10-28');
    await expect(date(page, '2026-10-28')).toHaveAttribute('aria-current', 'date');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('restores the month, calendar selection, event focus and scroll through Back and Forward', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 }); await openMonth(page);
    const sources = calendar(page).locator('details[data-calendar-agenda-sources]');
    const scroll = page.locator('[data-recued-webclient-content]');
    const workCalendar = sources.getByRole('checkbox', { name: 'work', exact: true });
    await sources.locator('summary').press('Enter');
    await workCalendar.focus();
    const readingPosition = await scroll.evaluate(node => { node.scrollTop = 120; return node.scrollTop; });
    expect(readingPosition).toBeGreaterThan(0);
    await page.keyboard.press('Space');
    await expect(workCalendar).not.toBeChecked();
    await expect(workCalendar).toBeFocused();
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(readingPosition);
    const event = cell(page, '2026-10-28').getByRole('button', { name: /Customer planning/ });
    await event.scrollIntoViewIfNeeded();
    const position = await scroll.evaluate(node => node.scrollTop);
    expect(position).toBeGreaterThan(0); await event.click(); await expect(page.locator('.calendar-event')).toContainText('Customer planning');
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(event).toBeFocused(); await expect(calendar(page).getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(sources.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await expect(calendar(page).getByLabel('Selected date', { exact: true })).toHaveValue('2026-10-28');
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
    await event.click(); await expect(page.locator('.calendar-event')).toBeVisible();
    await page.goBack(); await expect(event).toBeFocused();
    await page.goForward(); await expect(page.locator('.calendar-event')).toBeVisible();
    await page.goBack(); await expect(event).toBeFocused();
    await expect(sources.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
  });

  test('restores the scrolled day agenda and exact event focus on desktop after browser Back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openMonth(page);
    const sources = calendar(page).locator('details[data-calendar-agenda-sources]');
    await sources.locator('summary').click();
    await sources.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    await sources.locator('summary').click();
    await page.evaluate(() => window.__calendarEvent.moveSavedEvent(Date.parse('2026-10-29T19:00:00Z')));
    await refreshCalendar(calendar(page));
    const chosen = date(page, '2026-10-29');
    await expect(chosen).toHaveAttribute('aria-label', /104 saved events$/);
    await chosen.press('Enter');
    await expect(selected(page).getByRole('heading')).toBeFocused();
    const event = selected(page).getByRole('button', { name: /Customer planning/ });
    const dayScroll = selected(page).locator('[data-calendar-month-pane-scroll]');
    const content = page.locator('[data-recued-webclient-content]');
    await event.scrollIntoViewIfNeeded();
    const dayPosition = await dayScroll.evaluate(node => node.scrollTop);
    const pagePosition = await content.evaluate(node => node.scrollTop);
    expect(dayPosition).toBeGreaterThan(0);
    await event.click();
    await expect(page.locator('.calendar-event')).toContainText('Customer planning');
    expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#data/calendar/record/local/cal:local:event-1');
    await page.goBack();
    await expect(event).toBeFocused();
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    expect(await dayScroll.evaluate(node => node.scrollTop)).toBe(dayPosition);
    expect(await content.evaluate(node => node.scrollTop)).toBe(pagePosition);
    await page.setViewportSize({ width: 1279, height: 800 });
    await expect(dayScroll).toHaveCount(0);
    await expect(event).toBeFocused();
    await expect(event).toBeInViewport();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(dayScroll).toBeVisible();
    await expect(event).toBeFocused();
    await expect(event).toBeInViewport();
    await sources.locator('summary').click();
    await expect(sources.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
  });

  test('jumps to matching dates on desktop and restores the exact search result and scroll on Back', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await openMonth(page);
    await page.evaluate(() => window.__calendarEvent.moveSavedEvent(Date.parse('2026-10-31T19:00:00Z')));
    await refreshCalendar(calendar(page));
    const chosen = date(page, '2026-10-31');
    await expect(chosen).toHaveAttribute('aria-label', /3 saved events$/);
    const search = calendar(page).getByRole('searchbox', { name: 'Search this month', exact: true });
    await search.fill('a');
    const results = calendar(page).getByRole('region', { name: 'Matching events', exact: true });
    await expect(results.getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    await expect(date(page, '2026-10-01')).toBeInViewport();

    const content = page.locator('[data-recued-webclient-content]');
    const resultScroll = results.locator('[data-calendar-month-pane-scroll]');
    await chosen.scrollIntoViewIfNeeded();
    const gridPosition = await content.evaluate(node => node.scrollTop);
    await chosen.press('Enter');
    const heading = results.getByRole('heading', { name: 'Saturday, Oct 31', exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    expect(await content.evaluate(node => node.scrollTop)).toBe(gridPosition);
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');

    const event = results.getByRole('button', { name: /Customer planning/ });
    await event.scrollIntoViewIfNeeded();
    const resultPosition = await resultScroll.evaluate(node => node.scrollTop);
    const pagePosition = await content.evaluate(node => node.scrollTop);
    expect(resultPosition).toBeGreaterThan(0);
    await event.click();
    await expect(page.locator('.calendar-event')).toContainText('Customer planning');
    await page.goBack();
    await expect(calendar(page).locator('#calendar-search-status')).toHaveText('106 matching saved events in this month.');
    await expect(event).toBeFocused();
    await expect(event).toBeInViewport();
    await expect(search).toHaveValue('a');
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    expect(await resultScroll.evaluate(node => node.scrollTop)).toBe(resultPosition);
    expect(await content.evaluate(node => node.scrollTop)).toBe(pagePosition);

    const exactMatch = calendar(page).locator('.calendar-agenda-event').filter({ hasText: 'Customer planning' });
    await page.setViewportSize({ width: 1279, height: 620 });
    await expect(results).toHaveCount(0);
    await expect(exactMatch).toBeFocused();
    await expect(exactMatch).toBeInViewport();
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(event).toBeFocused();
    await expect(event).toBeInViewport();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(selected(page)).toContainText('Customer planning');
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  });

  test('marks partial counts, keeps ready events usable and drops late replies from an older month', async ({ page }) => {
    await openMonth(page); await page.evaluate(() => window.__calendarAgenda.fail('work'));
    await refreshCalendar(calendar(page));
    await expect(calendar(page).getByRole('alert')).toContainText('unavailable');
    await expect(date(page, '2026-10-29')).toHaveAttribute('aria-label', /103 saved events so far; count incomplete$/);
    await expect(cell(page, '2026-10-30').locator('.calendar-month-count')).toHaveText('?');
    await date(page, '2026-10-29').click(); await expect(selected(page).getByRole('button', { name: /Planning slot/ })).toHaveCount(103);
    await page.evaluate(() => window.__calendarAgenda.fail(null));
    await calendar(page).getByRole('button', { name: 'Reload calendar', exact: true }).click();
    await expect(date(page, '2026-10-29')).toHaveAttribute('aria-label', /103 saved events$/);
    await page.evaluate(() => window.__calendarAgenda.holdNext('work'));
    await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__calendarAgenda.pending())).toBe(true);
    await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect(calendar(page).locator('.calendar-agenda-range')).toHaveText('December 2026');
    await page.evaluate(() => window.__calendarAgenda.release());
    await expect(date(page, '2026-12-06')).toHaveAttribute('aria-label', /0 saved events$/);
    await expect(calendar(page).getByRole('button', { name: /Remote planning/ })).toHaveCount(0);
  });

  test('uses the selected month day when starting a new event and keeps Agenda available', async ({ page }) => {
    await openMonth(page); await calendar(page).getByRole('button', { name: 'Next month', exact: true }).click();
    await expect(date(page, '2026-11-06')).toHaveAttribute('aria-label', /1 saved event$/);
    await date(page, '2026-11-06').click(); await calendar(page).getByRole('button', { name: 'New event', exact: true }).click();
    const form = page.getByRole('region', { name: 'New event', exact: true });
    expect((await form.getByLabel('Starts', { exact: true }).inputValue()).slice(0, 10)).toBe('2026-11-06');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await calendar(page).getByRole('button', { name: 'Agenda', exact: true }).click();
    await expect(calendar(page).getByLabel('Agenda start date')).toHaveValue('2026-11-06');
    await expect(page.locator('[data-calendar-month]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__calendarEvent.creates)).toEqual([]);
  });
});

test.describe('Local event deletion', () => {
  const reviewDeletion = async (page: Page) => {
    await page.locator('.calendar-event-more summary').click();
    await clickActionGlyph(page, page.getByRole('button', { name: 'Delete event', exact: true }));
    const review = page.getByRole('region', { name: 'Delete event', exact: true });
    await expect(review).toBeVisible();
    await expect(review.getByRole('button', { name: 'Keep event', exact: true })).toBeFocused();
    return review;
  };

  test('deletes a reviewed event once and returns to the same agenda date and calendar filter', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-10-28T12:00:00Z'));
    await installCalendarEventFixture(page, 'timed', true);
    await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await page.evaluate(() => window.__app.setHash('#data/calendar'));
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await agenda.getByLabel('Agenda start date').fill('2026-10-25');
    await agenda.locator('summary').click();
    await agenda.getByRole('checkbox', { name: 'work', exact: true }).uncheck();
    await agenda.getByRole('button', { name: /Customer planning/ }).click();
    let review = await reviewDeletion(page);
    await expect(review).toContainText('Customer planning');
    await expect(review).toContainText('America/Los_Angeles');
    expect(await page.evaluate(() => window.__calendarEvent.deletes.length)).toBe(0);
    await review.getByRole('button', { name: 'Keep event', exact: true }).click();
    await expect(review).toHaveCount(0);
    review = await reviewDeletion(page);
    await page.locator('.calendar-event').screenshot({ path: testInfo.outputPath('local-deletion-desktop.png') });
    await page.evaluate(() => window.__calendarEvent.holdNextSave());
    await clickActionGlyph(page, review.getByRole('button', { name: 'Delete event', exact: true }));
    const pending = review.getByRole('button', { name: 'Deleting…', exact: true });
    await expect(pending).toHaveAttribute('aria-disabled', 'true');
    await clickActionGlyph(page, pending);
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(review).toBeVisible();
    expect(await page.evaluate(() => window.__calendarEvent.deletes.length)).toBe(1);
    await page.evaluate(() => window.__calendarEvent.releaseSave());
    await expect(agenda).toBeVisible();
    await expect(agenda.getByRole('button', { name: /Customer planning/ })).toHaveCount(0);
    await expect(agenda.getByLabel('Agenda start date')).toHaveValue('2026-10-25');
    await expect(agenda.getByRole('checkbox', { name: 'work', exact: true })).not.toBeChecked();
    await expect(page.locator('[data-calendar-deletion-notice]')).toHaveText('Event is no longer in this calendar.');
    await expect(agenda.getByLabel('Agenda start date')).toBeFocused();
    expect(await page.evaluate(() => window.__calendarEvent.deletes)).toEqual([{
      slug: 'local', source_id: 'event-1', expected_incarnation: 'local-calendar-1', expected_version: 'v1',
    }]);
    expect(await page.evaluate(() => [window.__calendarEvent.writes.length, window.__calendarEvent.creates.length])).toEqual([0, 0]);
  });

  test('checks a lost all-day deletion reply on a phone without repeating the write', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await boot(page, 'all-day');
    const review = await reviewDeletion(page);
    await expect(review).toContainText('October 31'); await expect(review).toContainText('November 2');
    await expect(review).toContainText('All day');
    await page.locator('.calendar-event').screenshot({ path: testInfo.outputPath('local-deletion-phone.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.locator('.calendar-event').screenshot({ path: testInfo.outputPath('local-deletion-phone-dark.png') });
    await page.evaluate(() => window.__calendarEvent.loseNextReply());
    await review.getByRole('button', { name: 'Delete event', exact: true }).click();
    const check = review.getByRole('button', { name: 'Check deletion', exact: true });
    await expect(check).toBeFocused();
    await expect(review.getByRole('button', { name: 'Delete event', exact: true })).toHaveCount(0);
    await page.evaluate(() => window.__calendarEvent.setReadAvailable(false));
    await clickActionGlyph(page, check);
    await expect(review.getByRole('alert')).toContainText('unavailable');
    expect(await page.evaluate(() => window.__calendarEvent.deletes.length)).toBe(1);
    await page.evaluate(() => window.__calendarEvent.setReadAvailable(true));
    await clickActionGlyph(page, check);
    const agenda = page.getByRole('region', { name: 'Calendar agenda', exact: true });
    await expect(agenda).toBeVisible();
    await expect(agenda.getByRole('button', { name: /Team retreat/ })).toHaveCount(0);
    await expect(page.locator('[data-calendar-deletion-notice]')).toBeVisible();
    expect(await page.evaluate(() => [window.__calendarEvent.deletes.length, window.__calendarEvent.deletionChecks.length])).toEqual([1, 2]);
  });

  test('requires a new review after the event changes and never treats a replaced calendar as deletion', async ({ page }) => {
    await boot(page);
    let review = await reviewDeletion(page);
    await page.evaluate(() => window.__calendarEvent.changeSavedTitle('Updated by another client'));
    await review.getByRole('button', { name: 'Delete event', exact: true }).click();
    await review.getByRole('button', { name: 'Check deletion', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(page.locator('.calendar-event h2')).toHaveText('Updated by another client');
    expect(await page.evaluate(() => window.__calendarEvent.deletes.length)).toBe(1);
    review = await reviewDeletion(page);
    await expect(review).toContainText('Updated by another client');
    await page.evaluate(() => window.__calendarEvent.loseNextReply());
    await review.getByRole('button', { name: 'Delete event', exact: true }).click();
    await expect(review.getByRole('button', { name: 'Check deletion', exact: true })).toBeVisible();
    await page.evaluate(() => window.__calendarEvent.replaceCalendar());
    await review.getByRole('button', { name: 'Check deletion', exact: true }).click();
    await expect(review.getByRole('alert')).toContainText('removed or replaced');
    await expect(page.locator('[data-calendar-deletion-notice]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__calendarEvent.deletes.map(request => request.expected_version))).toEqual(['v1', 'v2']);
  });

  for (const mode of ['connected', 'timed'] as const) {
    test(`keeps deletion unavailable for ${mode === 'connected' ? 'a connected calendar' : 'an older local server'}`, async ({ page }) => {
      await boot(page, mode);
      if (mode === 'timed') {
        await page.evaluate(() => window.__calendarEvent.setDeleteSupported(false));
        await page.getByRole('button', { name: '← Back', exact: true }).click();
        await page.getByRole('region', { name: 'Calendar agenda', exact: true }).getByRole('button', { name: /Customer planning/ }).click();
      }
      await expect(page.locator('.calendar-event h2')).toHaveText('Customer planning');
      const more = page.locator('.calendar-event-more summary');
      if (await more.isVisible()) await more.click();
      await expect(page.getByRole('button', { name: 'Delete event', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Cancel this occurrence', exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => window.__calendarEvent.deletes.length)).toBe(0);
    });
  }
});
