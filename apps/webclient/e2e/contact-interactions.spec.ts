import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installContactFollowUpFixture } from './helpers/contact-follow-up-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 }, timezoneId: 'America/Los_Angeles' });

test('logs a backdated call, edits it in Activity, and confirms removal', async ({ page }) => {
  const fixture = await installContactFollowUpFixture(page, { contactInteractions: true });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&settle_reads=1#data/contact/${encodeURIComponent(fixture.person.email)}`);
    await page.waitForFunction(() => window.__app?.ready === true);
    const activity = page.locator('[data-contact-activity-scope]');
    const log = activity.getByRole('button', { name: 'Log interaction', exact: true });
    await expect(log).toBeVisible();
    await log.press('Enter');
    const draft = page.getByRole('dialog', { name: 'Log interaction', exact: true });
    const summary = draft.getByRole('textbox', { name: 'Summary' });
    const save = draft.getByRole('button', { name: 'Log interaction', exact: true });
    await expect(summary).toBeFocused();
    await expect(save).toBeInViewport();
    await expect(draft.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await draft.getByLabel('When it happened').fill('2026-10-30T09:00');
    await summary.fill('Friday delivery confirmed <img src=x>');
    fixture.fail('yours.change', '');
    await save.click();
    await expect(draft.getByRole('alert')).toContainText('interrupted');
    await expect(summary).toHaveValue('Friday delivery confirmed <img src=x>');
    fixture.fail('yours.change', '', false);
    await save.click();
    await expect(draft).toHaveCount(0);
    await expect(log).toBeFocused();

    const rows = activity.locator('.memory-timeline-entry');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Recent appointment');
    await expect(rows.nth(1)).toContainText('Friday delivery confirmed <img src=x>');
    await expect(page.locator('[data-recued-data-contact-detail] img')).toHaveCount(0);
    expect(fixture.contactEpisodes()).toMatchObject([{
      title: 'Friday delivery confirmed <img src=x>', contact_interaction: 'phone_call',
      people: [fixture.person.contact_id], when: { from: Date.parse('2026-10-30T16:00:00Z') },
    }]);

    await activity.getByRole('combobox', { name: 'Who acted' }).selectOption('user_self');
    await activity.getByRole('button', { name: 'Apply filters' }).click();
    await expect(rows).toHaveCount(1);
    await rows.getByRole('button', { name: 'Edit phone call' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit interaction' });
    await expect(edit.getByLabel('When it happened')).toHaveValue('2026-10-30T09:00');
    await edit.getByRole('combobox', { name: 'Type' }).selectOption('in_person_visit');
    await edit.getByRole('textbox', { name: 'Summary' }).fill('Shipment received at the warehouse.');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Shipment received at the warehouse.');
    await expect(activity.getByRole('combobox', { name: 'Who acted' })).toHaveValue('user_self');

    await rows.getByRole('button', { name: 'Remove in-person visit' }).click();
    const remove = page.getByRole('dialog', { name: 'Remove interaction' });
    await remove.getByRole('button', { name: 'Cancel' }).press('Escape');
    await expect(rows.getByRole('button', { name: 'Remove in-person visit' })).toBeFocused();
    await rows.getByRole('button', { name: 'Remove in-person visit' }).click();
    await remove.getByRole('button', { name: 'Remove interaction', exact: true }).click();
    await expect(rows).toHaveCount(0);
    await expect(activity.getByText('Interaction removed.', { exact: true })).toBeVisible();
    await expect(log).toBeFocused();
    expect(fixture.contactEpisodes()).toEqual([]);
  } finally { fixture.dispose(); }
});
