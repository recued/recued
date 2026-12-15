import { expect, test, type Locator } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskNoteSourceFixture } from './helpers/task-note-source-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

const position = (row: Locator) => row.evaluate(node => {
  let host = node.parentElement;
  while (host && !(host.scrollHeight > host.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(host).overflowY))) {
    host = host.parentElement;
  }
  return { rowTop: Math.round(node.getBoundingClientRect().top), scrollTop: Math.round((host ?? document.scrollingElement)?.scrollTop ?? 0) };
});

test('shows the linked customer in each booking row and restores the filtered roster through both touch Back paths', async ({ page }) => {
  const fixture = await installTaskNoteSourceFixture(page, {
    bookingCalendarConflicts: true,
    caller(method, args) {
      if (method === 'yours.spheres') return { result: { placements: (args.refs as { id: string }[]).map(ref => ({
        ref, sphere: ref.id === 'roster-5' ? 'personal' : 'professional', reason: 'User choice',
      })) } };
    },
  });
  try {
    const now = Date.parse('2026-12-12T18:00:00Z');
    const day = 86_400_000;
    await fixture.setNow(now);
    const prior = await fixture.seedContact('prior@example.test', 'Former booking contact');
    const priya = await fixture.seedContact('priya@example.test', 'Priya Shah');
    const mateo = await fixture.seedContact('mateo@example.test', 'Mateo Ruiz');
    fixture.mergeContacts([prior.email], priya.email);
    fixture.registerSource('remote.booking', 'booking', false, 'connection');
    const titles = [
      'Design consultation', 'Design consultation', 'Planning consultation', 'Operations consultation',
      'Service consultation', 'Follow-up consultation', 'Site visit', 'Intake call', 'Office walk-through',
      'Quarterly consultation', 'Billing review', 'Review session',
    ];
    titles.forEach((title, index) => fixture.seedBooking('roster-' + index, {
      source_id: [6, 10, 11].includes(index) ? 'remote.booking' : 'recued.booking', title,
      lifecycle_state: index === 6 ? 'no_show' : index === 7 ? 'pending' : index === 11 ? 'cancelled' : 'confirmed',
      slot_start_at: index === 7 ? undefined : now + index * day,
      slot_end_at: index === 7 ? undefined : now + index * day + 2_700_000,
      counterparty_contact_id: index === 0 ? prior.contact_id : index === 1 ? mateo.contact_id : undefined,
    }, now - index * day));

    await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1&server_profiles=multiple#data/booking');
    const rows = page.locator('.work-entity-list-row-button[data-kind="booking"]');
    const row = (index: number) => rows.and(page.locator('[data-entity-id="roster-' + index + '"]'));
    await expect(rows).toHaveCount(12);
    await expect(page.getByRole('combobox', { name: 'Collection', exact: true }).locator('option:checked')).toHaveText('Bookings');
    await expect(page.getByRole('button', { name: 'Check calendar conflicts', exact: true })).toBeInViewport();
    await expect(row(0)).toContainText('Priya Shah');
    await expect(row(0)).toContainText('2026-12-12 10:00–10:45');
    await expect(row(1)).toContainText('Mateo Ruiz');
    await expect(row(6)).toContainText('No show');
    await expect(row(7)).toContainText('No time agreed');
    expect(fixture.reads.filter(read => read.method === 'contact.get')).toEqual([]);

    const filters = page.getByRole('button', { name: 'Booking filters', exact: true });
    const source = page.locator('select[data-action="select-source"]');
    const status = page.locator('select[data-action="filter-booking-lifecycle"]');
    const sphere = page.locator('select[data-data-sphere]');
    const search = page.getByRole('searchbox', { name: 'Search bookings', exact: true });
    await expect(status).toBeHidden();
    await filters.tap();
    await source.selectOption('recued.booking');
    await status.selectOption('confirmed');
    await search.fill('consultation');
    await expect(rows).toHaveCount(7);
    await sphere.selectOption('professional');
    await expect(rows).toHaveCount(6);
    await filters.tap();
    await expect(filters).toHaveAccessibleDescription(/Confirmed · Recued · Work \(loaded records\)/);

    const opener = row(9);
    await opener.scrollIntoViewIfNeeded();
    const before = await position(opener);
    expect(before.scrollTop).toBeGreaterThan(0);
    for (const back of [
      () => page.getByRole('button', { name: 'Back to bookings', exact: true }).tap(),
      () => page.goBack(),
    ]) {
      await opener.tap();
      await expect(page.locator('.work-entity-booking-detail[data-booking-id="roster-9"]')).toBeVisible();
      await back();
      await expect(page).toHaveURL(/#data\/booking$/);
      await expect(search).toHaveValue('consultation');
      await expect(source).toHaveValue('recued.booking');
      await expect(status).toHaveValue('confirmed');
      await expect(sphere).toHaveValue('professional');
      await expect(rows).toHaveCount(6);
      await expect(opener).toBeFocused();
      await expect.poll(() => position(opener)).toEqual(before);
    }
    expect(fixture.booking('roster-0').counterparty_contact_id).toBe(prior.contact_id);
    expect(fixture.writes).toEqual([]);
  } finally {
    fixture.dispose();
  }
});
