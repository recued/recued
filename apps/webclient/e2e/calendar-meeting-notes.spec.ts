import { expect, test } from '@playwright/test';
import { calendarMeetingEntryHref } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCalendarTaskFixture } from './helpers/calendar-task-fixture.js';

installFullAppHooks();
test.use({ timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 } });

test('a recurring series shares one saved note and reopens the original entry after a reschedule', async ({ page }) => {
  const fixture = await installCalendarTaskFixture(page);
  fixture.repeatMeeting();
  const original = fixture.seedNote('running', 'Planning log', 'Previous decisions stay here.');
  const [first, unrelated, second] = fixture.snapshots;
  const base = HARNESS_URL + '?journey=verification&server_profiles=multiple';
  const firstHref = calendarMeetingEntryHref(first!.calendar_follow_up!);
  const notes = page.getByRole('region', { name: 'Meeting notes', exact: true });
  const choose = notes.getByRole('button', { name: 'Link a series note', exact: true });
  const add = notes.getByRole('button', { name: 'Add meeting entry', exact: true });
  const entry = notes.getByRole('button', { name: 'Open meeting entry', exact: true });
  const reader = page.locator('.work-entity-note-reader');
  const editor = page.locator('.work-entity-dialog[data-kind="note"][data-mode="edit"]');
  const text = editor.locator('textarea[data-form-field="body"]');
  const content = 'Agreed to send the delivery schedule today.';
  try {
    await page.goto(base + firstHref);
    await choose.click();
    const picker = page.getByRole('dialog', { name: 'Choose an existing note', exact: true });
    await picker.getByRole('searchbox').fill('Planning log');
    await picker.getByRole('button', { name: 'Search notes', exact: true }).click();
    await picker.getByRole('button', { name: 'Use note Planning log', exact: true }).click();
    await expect(add).toBeVisible();

    await add.click();
    await expect(text).toBeFocused();
    const draft = await text.inputValue();
    expect(draft).toBe(original.body + '\n\n## [October 28, 2026](<' + firstHref + '>)\n\n');
    expect(fixture.note(original.id)?.body).toBe(original.body);
    await text.fill(draft + content);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    const heading = reader.getByRole('heading', { name: /^October 28, 2026/u });
    await expect(heading).toBeFocused();
    await expect(reader).toContainText(content);
    expect(fixture.writes).toMatchObject([{ kind: 'note', id: original.id, expected_revision: expect.stringMatching(/^[a-f0-9]{64}$/u) }]);
    await page.goBack();
    await expect(page).toHaveURL(base + firstHref);
    await expect(entry).toBeFocused();

    // A matching title in another calendar is a different series.
    await page.goto(base + calendarMeetingEntryHref(unrelated!.calendar_follow_up!));
    await expect(choose).toBeVisible();
    await expect(entry).toHaveCount(0);

    await fixture.reschedule(Date.parse('2026-10-29T17:00:00Z'));
    await page.goto(base + firstHref);
    await entry.click();
    await expect(heading).toBeFocused();
    await expect(reader).toContainText(content);

    await page.goto(base + calendarMeetingEntryHref(second!.calendar_follow_up!));
    await expect(add).toBeVisible();
    await notes.getByRole('button', { name: 'Open Planning log', exact: true }).click();
    await expect(reader).toContainText(content);
    await page.goBack();
    await add.click();
    const secondDraft = draft + content + '\n\n## [November 4, 2026](<' + calendarMeetingEntryHref(second!.calendar_follow_up!) + '>)\n\n';
    await expect(text).toHaveValue(secondDraft);
    expect(fixture.note(original.id)?.body).toBe(draft + content);
    await text.fill(secondDraft + 'Reviewed the delivery schedule.');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader.getByRole('heading', { name: /^November 4, 2026/u })).toBeFocused();
    expect(fixture.note(original.id)?.body).toBe(secondDraft + 'Reviewed the delivery schedule.');
  } finally { fixture.dispose(); }
});
