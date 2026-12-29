import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/** D-343 slice 5 — what the owner records in Close the day, read back in Yours: Episodes by the day
 *  each happened, and a pursuit's history and when it was last worked on (D-342 §7). The fixture's
 *  records (`&closing_days=1`) are whole days on the browser's clock; it is Saturday 17 October. */
installFullAppHooks();

test('Episode notes keep all participants, including contacts outside the list and unavailable references', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_episode_workspace&episode_people#yours/episodes/episode/team-lunch`);
  const route = page.locator('[data-recued-yours]');
  const people = route.getByText('With Ana, Mira, Unavailable contact · 83612340', { exact: true });
  await expect(people).toBeVisible();
  await route.getByRole('button', { name: 'Edit note' }).click();
  const notes = route.getByLabel('Notes', { exact: true });
  await expect(notes).toBeFocused();
  await notes.fill('By the window.\nBring three copies.');
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(people).toBeVisible();
  await route.getByRole('button', { name: 'Correct details' }).click();
  await expect(notes).toHaveValue('By the window.\nBring three copies.');
  await route.getByRole('button', { name: 'Remove Mira' }).click();
  await expect(route.getByText(/Saving removes this episode from the history of Mira/)).toBeVisible();
  await route.getByLabel('Place', { exact: true }).clear();
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByText('With Ana, Unavailable contact · 83612340', { exact: true })).toBeVisible();
  await expect(route.getByText(/Harbor Hall/)).toHaveCount(0);
  await route.getByRole('button', { name: 'Correct details' }).click();
  await route.getByLabel('Add a person', { exact: true }).fill('Mira');
  await expect(route.getByRole('option', { name: /Mira/ })).toBeVisible();
  // Typed and not chosen is nobody yet. Until 2026-12-25 the name was dropped here and the episode saved without her.
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.locator('.yours-field-error')).toHaveText('Choose a contact or clear the search.');
  await route.getByRole('option', { name: /Mira/ }).click();
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByText('With Ana, Unavailable contact · 83612340, Mira', { exact: true })).toBeVisible();
});

test.describe('Episodes on wide touch', () => {
  test.use({ viewport: { width: 1440, height: 800 }, hasTouch: true });

  test('The touch timeline groups episodes by when they happened and opens the selected record', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/episodes`);
    const route = page.locator('[data-recued-yours]');
    const days = route.locator('[data-yours-episode-day]');
    await expect(days.first()).toBeVisible();
    const timeline = route.getByRole('group', { name: 'Episode timeline', exact: true });
    await expect(timeline).toBeVisible();
    expect(await days.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.yoursEpisodeDay)))
      .toEqual(['2026-10-16', '2026-10-15', '2026-10-14', '2026-10-12', '2026-10-10', '2026-09-01']);
    await expect(days.first().locator('h3').first()).toHaveText(new Date(2026, 9, 16).toLocaleDateString(undefined,
      { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }));
    // Monday's records were written on Thursday, after Wednesday's: they sit on Monday.
    const monday = route.locator('[data-yours-episode-day="2026-10-12"]');
    await expect(monday.getByRole('button')).toHaveCount(2);
    await expect(monday.getByRole('button', { name: 'Ran 5 km', exact: true })).toBeVisible();
    const lesson = monday.getByRole('button', { name: 'Spanish lesson', exact: true });
    await expect(lesson).toHaveAccessibleDescription('Skipped');
    await lesson.tap();
    const preview = route.getByRole('region', { name: 'Episode preview', exact: true });
    await expect(preview.getByText('Skipped · your record', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Back to episodes', exact: true }).tap();
    await expect(lesson).toBeFocused();
    await timeline.locator('[data-yours-episode-row="walk"]').tap();
    const walk = preview.locator('[data-yours-episode="walk"]');
    await expect(walk.locator('.yours-event-date')).toHaveText(new Date(2026, 9, 14).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }));
    await expect(route.getByText('place unknown', { exact: false })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test.describe('Desktop Episodes', () => {
  test.use({ viewport: { width: 1280, height: 650 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('An episode correction keeps its draft through resize and Back follows it onto another page', async ({ page }) => {
    const desktop = { width: 1280, height: 620 };
    await page.setViewportSize(desktop);
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    const address = `${HARNESS_URL}?yours=demo&yours_episode_workspace#yours/episodes`;
    await page.goto(address);
    const route = page.locator('[data-recued-yours]');
    const timeline = route.getByRole('group', { name: 'Episode timeline', exact: true });
    const scope = route.getByLabel('Sphere on this page', { exact: true });
    await scope.selectOption('professional');
    await expect(timeline.getByRole('button', { name: 'Personal check-in', exact: true })).toHaveCount(0);
    await expect(timeline.locator('[data-yours-episode-day]').first()).toHaveAttribute('data-yours-episode-day', '2026-11-22');
    const oldDay = timeline.locator('[data-yours-episode-day="2026-10-17"]');
    const review = timeline.locator('[data-yours-episode-row="design-review"]');
    await expect(oldDay.getByRole('button', { name: 'Design review', exact: true })).toHaveCount(1);
    await review.scrollIntoViewIfNeeded();
    await review.press('Enter');
    const preview = route.getByRole('region', { name: 'Episode preview', exact: true });
    await expect(preview.getByText('With Ana', { exact: true })).toBeVisible();
    await expect(preview.getByText('Confirm the prototype photos before sharing.', { exact: true })).toBeVisible();
    await expect(preview.getByRole('link', { name: 'Open source record', exact: true })).toHaveAttribute('href', /personal.*flowers/u);
    const menu = preview.getByLabel('More actions for Design review', { exact: true });
    const open = preview.getByRole('link', { name: 'Open episode', exact: true });
    await menu.press('Enter');
    await open.scrollIntoViewIfNeeded();
    const scroll = await timeline.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    const backToEpisodes = route.getByRole('link', { name: 'Back to episodes', exact: true });
    await open.press('Enter');
    await expect(page).toHaveURL(/#yours\/episodes\/episode\/design-review$/u);
    await expect(backToEpisodes).toBeVisible();
    const detail = route.locator('[data-yours-episode="design-review"]');
    const correct = detail.getByRole('button', { name: 'Correct details', exact: true });
    await expect(correct).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(address);
    await expect(scope).toHaveValue('professional');
    await expect(review).toHaveAttribute('aria-current', 'true');
    await expect(review).toBeFocused();
    await expect.poll(() => timeline.evaluate(node => node.scrollTop)).toBe(scroll);

    await menu.press('Enter');
    await open.press('Enter');
    await expect(backToEpisodes).toBeVisible();
    await correct.press('Enter');
    const form = route.locator('[data-yours-editor]');
    const from = form.getByLabel('From', { exact: true });
    const to = form.getByLabel('To', { exact: true });
    const place = form.getByLabel('Place', { exact: true });
    const notes = form.getByLabel('Notes', { exact: true });
    const correctedNotes = 'Confirm the September prototype photos.';
    const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
    const before = await writes();
    await from.fill('2026-09-24T09:30');
    await to.fill('2026-09-24T10:00');
    await place.fill('Project studio');
    await notes.fill(correctedNotes);
    await notes.focus();
    await notes.evaluate(input => (input as HTMLInputElement).setSelectionRange(12, 21));

    for (const viewport of [{ width: 390, height: 844 }, desktop]) {
      await page.setViewportSize(viewport);
      await expect(notes).toBeFocused();
      await expect(notes).toHaveValue(correctedNotes);
      expect(await notes.evaluate(input => {
        const { selectionStart, selectionEnd } = input as HTMLInputElement;
        return [selectionStart, selectionEnd];
      })).toEqual([12, 21]);
      await expect(from).toHaveValue('2026-09-24T09:30');
      await expect(to).toHaveValue('2026-09-24T10:00');
      await expect(place).toHaveValue('Project studio');
      await expect(form.getByRole('button', { name: 'Remove Ana', exact: true })).toBeVisible();
      await expect(form.getByLabel('Sphere', { exact: true })).toHaveValue('professional');
    }
    expect(await writes()).toBe(before);
    await form.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(detail.getByText(/Sep 24, 2026/u)).toBeVisible();
    await expect(detail.getByText(correctedNotes, { exact: true })).toBeVisible();
    expect(await writes()).toBe(before + 1);
    await page.goBack();
    await expect(page).toHaveURL(/#yours\/episodes\/page\/2$/u);
    await expect(scope).toHaveValue('professional');
    const newDay = timeline.locator('[data-yours-episode-day="2026-09-24"]');
    await expect(newDay.getByRole('button', { name: 'Design review', exact: true })).toHaveAttribute('data-yours-episode-row', 'design-review');
    await expect(review).toHaveAttribute('aria-current', 'true');
    await expect(review).toBeFocused();
    await expect(review).toBeInViewport();
    await expect(preview.getByText(correctedNotes, { exact: true })).toBeVisible();
    await expect(preview.getByRole('link', { name: 'Open source record', exact: true })).toHaveAttribute('href', /personal.*flowers/u);
  });
});

test.describe('Short phone Episodes', () => {
  test.use({ viewport: { width: 360, height: 620 }, isMobile: true, hasTouch: true, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('Paging and linked records restore the filtered timeline and exact episode position', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_episode_workspace&settle_reads=1#yours/episodes`);
    const route = page.locator('[data-recued-yours]');
    const timeline = route.getByRole('group', { name: 'Episode timeline', exact: true });
    const scope = route.getByLabel('Sphere on this page', { exact: true });
    const earlier = route.getByRole('link', { name: 'Earlier', exact: true });
    const scroller = page.locator('[data-recued-webclient-content]');
    await scope.selectOption('professional');
    await expect(earlier).toBeInViewport({ ratio: 1 });
    await earlier.tap();
    await expect(page).toHaveURL(/#yours\/episodes\/page\/2$/u);
    await expect(scope).toHaveValue('professional');
    await expect(timeline.getByRole('button').first()).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/#yours\/episodes$/u);
    await expect(scope).toHaveValue('professional');
    await expect(timeline.getByRole('button', { name: 'Personal check-in', exact: true })).toHaveCount(0);
    await earlier.tap();

    const row = timeline.getByRole('button', { name: 'Daily entry 61', exact: true });
    await row.scrollIntoViewIfNeeded();
    const scroll = await scroller.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await row.tap();
    const preview = route.getByRole('region', { name: 'Episode preview', exact: true });
    const heading = preview.getByRole('heading', { name: 'Daily entry 61', exact: true });
    const back = preview.getByRole('button', { name: 'Back to episodes', exact: true });
    await expect(heading).toBeFocused();
    await preview.getByRole('link', { name: 'Open source asset', exact: true }).tap();
    await expect(page).toHaveURL(/#yours\/asset\/passport$/u);
    await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#yours\/episodes\/page\/2$/u);
    await expect(heading).toBeFocused();
    await back.tap();
    await expect(scope).toHaveValue('professional');
    await expect(scroller).toHaveJSProperty('scrollTop', scroll);
    await expect(row).toBeFocused();

    await row.tap();
    await preview.getByLabel('More actions for Daily entry 61', { exact: true }).tap();
    await preview.getByRole('link', { name: 'Open episode', exact: true }).tap();
    await expect(page).toHaveURL(/#yours\/episodes\/episode\/daily-entry-61$/u);
    await route.getByRole('link', { name: 'Back to episodes', exact: true }).tap();
    await expect(heading).toBeFocused();
    await back.tap();
    await expect(scope).toHaveValue('professional');
    await expect(scroller).toHaveJSProperty('scrollTop', scroll);
    await expect(row).toBeFocused();
  });

  test('Retrying a date correction moves the exact namesake to its new day and page', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_episode_workspace&contact_history&yours_episode_fail_save&settle_reads=1#yours/episodes`);
    const route = page.locator('[data-recued-yours]');
    const timeline = route.getByRole('group', { name: 'Episode timeline', exact: true });
    const preview = route.getByRole('region', { name: 'Episode preview', exact: true });
    const scope = route.getByLabel('Sphere on this page', { exact: true });
    const row = timeline.locator('[data-yours-episode-row="design-review"]');
    const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
    await scope.selectOption('professional');
    await expect(timeline.getByRole('button', { name: 'Design review', exact: true })).toHaveCount(2);
    await row.tap();
    const correct = preview.getByRole('button', { name: 'Correct or annotate', exact: true });
    await expect(correct).toBeInViewport({ ratio: 1 });
    await correct.tap();
    const form = route.locator('[data-yours-editor]');
    const from = form.getByLabel('From', { exact: true });
    const to = form.getByLabel('To', { exact: true });
    const notes = form.getByLabel('Notes', { exact: true });
    const changedFrom = '2026-09-24T09:30';
    const changedTo = '2026-09-24T10:00';
    const changedNotes = 'Confirm the September prototype photos.';
    await from.fill(changedFrom);
    await to.fill(changedTo);
    await notes.fill(changedNotes);
    const save = form.getByRole('button', { name: 'Save', exact: true });
    await save.press('Enter');
    await expect(form.getByRole('alert')).toHaveText('The episode could not be saved. Try again.');
    await expect(from).toHaveValue(changedFrom);
    await expect(to).toHaveValue(changedTo);
    await expect(notes).toHaveValue(changedNotes);
    expect(await writes()).toBe(1);

    await save.tap();
    await expect(page).toHaveURL(/#yours\/episodes\/page\/2$/u);
    await expect(preview).toHaveAttribute('data-yours-episode-preview', 'design-review');
    await expect(preview.getByText(changedNotes, { exact: true })).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'Design review', exact: true })).toBeFocused();
    await preview.getByRole('button', { name: 'Back to episodes', exact: true }).tap();
    await expect(scope).toHaveValue('professional');
    await expect(timeline.locator('[data-yours-episode-day="2026-09-24"]').getByRole('button', { name: 'Design review', exact: true }))
      .toHaveAttribute('data-yours-episode-row', 'design-review');
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(await writes()).toBe(2);
  });
});

test('Pursuit review shows the last day worked only for a pursuit with recorded activity', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/pursuits`);
  const route = page.locator('[data-recued-yours]');
  const outline = route.getByRole('group', { name: 'Pursuit outline' });
  const preview = route.getByRole('region', { name: 'Pursuit preview' });
  await outline.getByRole('button', { name: 'Read more books', exact: true }).press('Enter');
  await expect(preview.getByText('Last worked on', { exact: true })).toBeVisible();
  await expect(preview.getByText(new Date(2026, 9, 16, 12).toLocaleDateString(undefined,
    { month: 'short', day: 'numeric', year: 'numeric' }), { exact: true })).toBeVisible();
  await preview.getByRole('button', { name: 'Back to pursuits', exact: true }).press('Enter');
  await outline.getByRole('button', { name: 'Learn guitar', exact: true }).press('Enter');
  await expect(preview.getByRole('heading', { name: 'Learn guitar', exact: true })).toBeFocused();
  await expect(preview.getByText('Last worked on', { exact: true })).toHaveCount(0);
  // The Assets tab leaves them out.
  await page.evaluate(() => { location.hash = '#yours/assets'; });
  await expect(route.locator('[data-yours-asset="passport"]')).toBeVisible();
  await expect(route.getByText('Read more books', { exact: true })).toHaveCount(0);
});

// 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — the day, not only the rule.
test('a pursuit\'s page says, under How often, when its next step, evening question and milestone idea can come', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1#yours/asset/read-books`);
  const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: name }) }).locator('dd');
  await expect(row('Next step')).toHaveText(`From ${day('2026-10-23')} · last done ${day('2026-10-16')}`);
  await expect(row('Asked in the evening')).toHaveText(`This evening · last done ${day('2026-10-16')}`);
  await expect(row('Milestone idea')).toHaveText(`Once you do it, or your progress or Where I am moves, from ${day('2027-01-14')}, then at most once a season`);
  expect(await facts.locator('dt').allTextContents()).toEqual(['Horizon', 'Where I am', 'How often', 'Next step', 'Asked in the evening', 'Milestone idea']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// 2026-12-08 (D-342 §47; the owner: "as long as user is able to take it off") — a pursuit taken off, on its page and its form.
test('a pursuit taken off says so on its page, and its form shows How often Off and Milestone ideas unticked, at phone and desktop widths', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1&pursuit_off=1#yours/asset/read-books`);
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    await expect(row('How often')).toHaveText('Off: no steps and no evening question');
    await expect(row('Next step')).toHaveText('None: How often is Off');
    await expect(row('Asked in the evening')).toHaveText('None: How often is Off');
    await expect(row('Milestone ideas')).toHaveText('Off: no milestone ideas for it');
    expect(await facts.locator('dt').allTextContents()).toEqual(['Horizon', 'Where I am', 'How often', 'Next step', 'Asked in the evening', 'Milestone ideas']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Edit pursuit' }).click();
    const form = page.locator('[data-yours-pursuit-editor]');
    await expect(form.getByLabel('How often', { exact: true })).toHaveValue('off');
    const ideas = form.getByLabel('Milestone ideas', { exact: true });
    await expect(ideas).toBeVisible(); await expect(ideas).not.toBeChecked();
    await expect(form.getByText('After a few weeks of sessions, your morning suggestions can offer a milestone to look into', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await ideas.boundingBox();
    expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
    // Closed, so the next width's page opens on its facts: an open form is kept across a reload.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
  }
});

// 2026-12-08 (D-342 §48) — where a pursuit is done, on its page and its form.
test('a pursuit\'s page says where it is done, after why, and its form keeps it, at phone and desktop widths', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_place=1#yours/asset/read-books`);
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    await expect(row('Where you do it')).toHaveText('The library on Main Street');
    expect(await facts.locator('dt').allTextContents()).toEqual(['Horizon', 'Where you do it', 'Where I am', 'How often']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Edit pursuit' }).click();
    const field = page.locator('[data-yours-pursuit-editor]').getByLabel('Where you do it (optional)', { exact: true });
    await expect(field).toHaveValue('The library on Main Street');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const box = await field.boundingBox();
    expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('[data-yours-pursuit-editor]')).toHaveCount(0);
  }
});

// 2026-12-07 (D-342 §42 slice 3; the owner: "do slice 3") — where a pursuit stands, in the numbers the morning reads.
test('a pursuit\'s page says its pace under its target date, as the morning reads it', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1&pursuit_pace=1#yours/asset/read-books`);
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    await expect(row('Pace')).toHaveText('Behind: 10 books to go in 2 months, about 0.93 a week; 0.5 a week so far');
    expect(await facts.locator('dt').allTextContents())
      .toEqual(['Horizon', 'Where I am', 'Target', 'Target date', 'Pace', 'How often', 'Next step', 'Asked in the evening', 'Milestone idea']);
    // Worked out, not kept: no field, so no word of who wrote it.
    expect(await row('Pace').getAttribute('data-yours-fact')).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

// 2026-12-11 (D-342 §56 slice 1; the owner: "so now we have two patterns: total, best?", then "reaching the goal does not
//   mean that the pursuit is stopped, and user may want to keep the pursuit even after the goal is reached") — a target
//   reached said so on its page, the pursuit still on, and the form counting its target as a best.
test('a pursuit\'s page says its target is reached with the pursuit still on, and its form counts the target as a best', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1&pursuit_pace=1&pursuit_kinds=1&pursuit_reached=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const facts = route.locator('[data-yours-pursuit-facts]');
  const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(row('Target')).toHaveText('12 books · reached');
    // Still worked toward: its next step comes, and it has no ending.
    await expect(row('Next step')).toBeVisible();
    await expect(row('Ended')).toHaveCount(0);
    expect(await fits()).toBe(true);
  }
  // Its Target row shows the target, so the Facts list does not list it again.
  await expect(route.locator('[data-yours-field="attributes.target"]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  const counts = form.getByLabel('Counts as', { exact: true });
  await expect(counts).toHaveValue('total');
  expect(await counts.locator('option').allTextContents())
    .toEqual(['A total: it adds up, such as hours or books', 'A best: one effort, such as the longest run or the fastest time']);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fits()).toBe(true);
  await counts.selectOption('best');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(row('Target')).toHaveText('12 books, a best · reached');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([{ action: 'asset.update', id: 'read-books', patch: { attributes: { target_kind: 'best' } } }]);
  await expect(route.locator('[data-yours-field="attributes.target_kind"]')).toHaveCount(0);
  // Opened again, the form reads it back as a best.
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  await expect(form.getByLabel('Counts as', { exact: true })).toHaveValue('best');
});

test('a pursuit\'s form from a server that does not read a total or a best offers no Counts as', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1&pursuit_pace=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[data-yours-pursuit-facts] dd[data-yours-fact="attributes.target"]')).toHaveText('12 books');
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Working toward (optional)', { exact: true })).toHaveValue('12 books');
  await expect(form.getByLabel('Counts as', { exact: true })).toHaveCount(0);
});

// 2026-12-07 (D-342 §43; the owner: "go") — how a pursuit has gone, on its page and for the owner alone.
test('a pursuit\'s page says how it has gone so far, under its pace', async ({ page }) => {
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_schedule=1&pursuit_pace=1&pursuit_outline=1#yours/asset/read-books`);
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    await expect(row('So far')).toHaveText(`15 sessions since ${day('2026-09-01')} · 4 in the last 2 weeks · 5 declined, 3 skipped`);
    expect(await facts.locator('dt').allTextContents())
      .toEqual(['Horizon', 'Where I am', 'Target', 'Target date', 'Pace', 'So far', 'How often', 'Next step', 'Asked in the evening', 'Milestone idea']);
    expect(await row('So far').getAttribute('data-yours-fact')).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

// 2026-12-06 (D-342 §35; the owner: "a completed tasks contribute to the pursuit") — a pursuit's tasks on its own page.
test('a pursuit\'s page lists its tasks, open ones first, adds one for it and ticks one done', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_tasks=1#yours/asset/read-books`);
  const tasks = page.locator('[data-recued-yours] [data-yours-pursuit-tasks]');
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  await expect(tasks.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(tasks.locator('[data-yours-pursuit-task="task-done"]')).toHaveText(`Finish The Trial · Done ${day('2026-10-14')}`);
  await tasks.getByRole('textbox', { name: 'Add a task for it' }).fill('Read The Castle');
  await tasks.getByRole('button', { name: 'Add task', exact: true }).click();
  const added = tasks.locator('[data-yours-pursuit-task="task-2"]');
  await expect(added).toContainText('Read The Castle');
  expect(await tasks.locator('[data-yours-pursuit-task]').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.yoursPursuitTask)))
    .toEqual(['task-2', 'task-done']);
  await added.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(added).toHaveText(`Read The Castle · Done ${day('2026-10-17')}`);
  await expect(added.getByRole('button')).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as { __pursuitTaskWrites?: unknown[] }).__pursuitTaskWrites)).toEqual([
    { method: 'work_entity.upsert', kind: 'task', title: 'Read The Castle', pursuit_ids: ['read-books'], idempotency_key: expect.stringMatching(/^yours:.+/u) },
    { method: 'work_entity.task.mark_done', id: 'task-2' }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Desktop pursuit overview keeps progress, the task composer and the latest history in reach', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&pursuit_tasks=1&pursuit_schedule=1&pursuit_history=1&history_page=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const overview = route.locator('[data-yours-pursuit-overview]');
  const summary = overview.getByRole('region', { name: 'Pursuit summary', exact: true });
  const tasks = overview.getByRole('region', { name: 'Tasks', exact: true });
  const history = overview.getByRole('region', { name: 'History', exact: true });
  const composer = tasks.getByRole('textbox', { name: 'Add a task for it', exact: true });
  const plan = summary.getByText('Pursuit details', { exact: true });
  const cadence = summary.getByText('How often', { exact: true });
  const finished = tasks.locator('[data-yours-pursuit-task="task-done"]');

  await expect(summary.getByText('2 books', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(summary.getByText('Next step', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(composer).toBeInViewport({ ratio: 1 });
  await expect(history.getByText(/^Last worked on /)).toBeInViewport({ ratio: 1 });
  await expect(history.getByRole('heading', { name: 'Read 40 pages', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(cadence).toBeHidden();
  await expect(finished).toBeHidden();
  await plan.press('Enter');
  await expect(cadence).toBeVisible();
  await plan.press('Enter');

  await composer.fill('Read The Castle');
  await composer.evaluate((input: HTMLInputElement) => input.setSelectionRange(5, 8));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(composer).toBeFocused();
  await expect(cadence).toBeVisible();
  await expect(finished).toBeVisible();
  await page.setViewportSize(desktop);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Read The Castle');
  expect(await composer.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([5, 8]);
  await expect(cadence).toBeHidden();
  await expect(finished).toBeHidden();

  await composer.press('Enter');
  const added = tasks.locator('[data-yours-pursuit-task="task-2"]');
  await expect(added).toBeVisible();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('');
  await composer.fill('A draft for the next task');
  await added.getByRole('button', { name: 'Done', exact: true }).press('Enter');
  await expect(added).toBeHidden();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('A draft for the next task');
  await expect(history.getByRole('heading', { name: 'Read The Castle', exact: true })).toBeVisible();
  await composer.fill('An edited draft for the next task');
  await history.getByRole('button', { name: 'Show earlier', exact: true }).press('Enter');
  await expect(history.getByText('Through Read the classics', { exact: true })).toBeVisible();
  await expect(composer).toHaveValue('An edited draft for the next task');
  await tasks.getByText('2 completed tasks', { exact: true }).press('Enter');
  await expect(added).toContainText('Done');
  await expect(added).toBeVisible();
  expect(await page.evaluate(() => (globalThis as { __pursuitTaskWrites?: unknown[] }).__pursuitTaskWrites)).toEqual([
    { method: 'work_entity.upsert', kind: 'task', title: 'Read The Castle', pursuit_ids: ['read-books'], idempotency_key: expect.stringMatching(/^yours:.+/u) },
    { method: 'work_entity.task.mark_done', id: 'task-2' },
  ]);
});

// 2026-12-06 (D-342 §36; the owner: "so how should a refusal be part of it, recorded and shown as it? (along with reason if
// have)") — a no is shown as one, with why.
test('a pursuit\'s page shows what the owner said no to as said no, with why, and a skip still as a skip', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&said_no=1#yours/asset/read-books`);
  const history = page.locator('[data-recued-yours] [data-yours-pursuit-history]');
  const no = history.locator('[data-yours-cited-episode="books-13"]');
  await expect(no.getByText('Said no · your record', { exact: true })).toBeVisible();
  await expect(no.getByText('Why: I hated the last one', { exact: true })).toBeVisible();
  await expect(history.locator('[data-yours-cited-episode="books-15"]').getByText('Skipped · your record', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// 2026-12-08 (D-342 §51; the owner: "go with the chat slice and dated pause") — a no until a day, in its History and its schedule.
test('a pursuit paused until a day says so in its History and under How often, at phone and desktop widths', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    // A fresh page each width: the same address again keeps the page, and its fixture, as the last width left them.
    await page.goto('about:blank');
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&said_no=1&said_no_until=1&pursuit_schedule=1#yours/asset/read-books`);
    const day = new Date('2027-01-04T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const history = page.locator('[data-recued-yours] [data-yours-pursuit-history]');
    await expect(history.locator('[data-yours-cited-episode="books-13"]').getByText(`Said no until ${day} · your record`, { exact: true })).toBeVisible();
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    await expect(row('Next step')).toHaveText(`Paused until ${day}`);
    await expect(row('Asked in the evening')).toHaveText(`Paused until ${day}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — its page ends the pause: the no stays in its History,
    //   and nothing says paused, nor offers to end it, after.
    const menu = page.locator(`[data-recued-yours] [data-yours-menu='["asset","read-books"]']`);
    await menu.getByLabel('More actions for Read more books', { exact: true }).click();
    await menu.getByRole('button', { name: 'End the pause', exact: true }).click();
    await expect(row('Next step')).not.toHaveText(/Paused until/u);
    await expect(row('Asked in the evening')).not.toHaveText(/Paused until/u);
    await expect(history.locator('[data-yours-cited-episode="books-13"]').getByText(`Said no until ${day} · your record`, { exact: true })).toBeVisible();
    // 2026-12-11 (D-342 §53) — the menu stays open through the change it made, so it is opened only when closed: clicked
    //   open, it closed, and a closed menu hides what it offers, so "no End the pause" held whatever it offered.
    if (!await menu.evaluate(node => (node as HTMLDetailsElement).open)) await menu.getByLabel('More actions for Read more books', { exact: true }).click();
    await expect(menu.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'End the pause', exact: true })).toHaveCount(0);
  }
});

// 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — its page pauses it too, until a day, as the chat can: the day it
//   comes up again, after today and within a year, and why.
test('a pursuit is paused from its page until a day, which its History and How often then say, at phone and desktop widths', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('about:blank');
    await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&said_no=1&pursuit_schedule=1#yours/asset/read-books`);
    const day = new Date('2026-11-02T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const facts = page.locator('[data-recued-yours] [data-yours-pursuit-facts]');
    const row = (name: string) => facts.locator('.yours-fact').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`, 'u') }) }).locator('dd');
    const menu = page.locator(`[data-recued-yours] [data-yours-menu='["asset","read-books"]']`);
    // Opened only when closed: it stays open through a change it made.
    const more = async () => { if (!await menu.evaluate(node => (node as HTMLDetailsElement).open)) await menu.getByLabel('More actions for Read more books', { exact: true }).click(); };
    await expect(row('Next step')).not.toHaveText(/Paused until/u);
    await more();
    await expect(menu.getByRole('button', { name: 'End the pause', exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Pause', exact: true }).click();
    const editor = page.locator('[data-recued-yours] [data-yours-editor]');
    await expect(editor.getByRole('heading', { name: 'Pause Read more books', exact: true })).toBeVisible();
    // The fixture's today is 17 October 2026: the day after it, to a year on.
    const until = editor.getByLabel('Paused until', { exact: true });
    await expect(until).toHaveAttribute('min', '2026-10-18');
    await expect(until).toHaveAttribute('max', '2027-10-17');
    await until.fill('2026-11-02');
    await editor.getByLabel('Why (optional)', { exact: true }).fill('Moving house');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await editor.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(row('Next step')).toHaveText(`Paused until ${day}`);
    await expect(row('Asked in the evening')).toHaveText(`Paused until ${day}`);
    const history = page.locator('[data-recued-yours] [data-yours-pursuit-history]');
    await expect(history.getByText(`Said no until ${day} · your record`, { exact: true })).toBeVisible();
    await expect(history.getByText('Why: Moving house', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Paused, it offers End the pause and no Pause; ended, Pause again.
    await more();
    await expect(menu.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: 'End the pause', exact: true }).click();
    await expect(row('Next step')).not.toHaveText(/Paused until/u);
    await more();
    await expect(menu.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    // The time it was ended is the host's: no fact says it (§52 showed "Pause lifted at" and its instant in ms).
    await expect(page.locator('[data-recued-yours]').getByText('Pause lifted at', { exact: true })).toHaveCount(0);
  }
});

// 2026-12-06 (D-342 §37; the owner: "or pursuits if benefit more than one), and the history shows that?") — one History.
test('a pursuit\'s History lists its records, its part\'s and its finished tasks, newest first, and shows earlier on asking', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_tasks=1&pursuit_history=1&history_page=3#yours/asset/read-books`);
  const history = page.locator('[data-recued-yours] [data-yours-pursuit-history]');
  const lines = history.locator('[data-yours-cited-episode], [data-yours-history-task]');
  const order = () => lines.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.yoursCitedEpisode ?? (node as HTMLElement).dataset.yoursHistoryTask));
  await expect(lines).toHaveCount(3);
  expect(await order()).toEqual(['books-16', 'books-15', 'task-done']);
  await expect(history.locator('[data-yours-history-task="task-done"]').getByText('Done · task', { exact: true })).toBeVisible();
  await history.getByRole('button', { name: 'Show earlier', exact: true }).click();
  await expect(lines).toHaveCount(6);
  expect(await order()).toEqual(['books-16', 'books-15', 'task-done', 'classics-14', 'books-10', 'books-01']);
  await expect(history.locator('[data-yours-cited-episode="classics-14"]').getByText('Through Read the classics', { exact: true })).toBeVisible();
  await expect(history.getByRole('button', { name: 'Show earlier', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// 2026-12-06 (D-342 §39; the owner: "yes go ahead", to milestones as dated parts) — a pursuit's path.
test('a pursuit\'s page shows its path, reached and next, and adds a milestone with its date', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&milestones=1#yours/asset/read-books`);
  const path = page.locator('[data-recued-yours] [data-yours-pursuit-path]');
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  await expect(path.getByRole('heading', { name: 'Path', exact: true })).toBeVisible();
  await expect(path.locator('[data-yours-milestone="m-series"]')).toHaveText(`✓ Finish the Earthsea series · ${day('2026-09-30')} · Reached`);
  await expect(path.locator('[data-yours-milestone="m-club"]')).toHaveText(`Join a book club · ${day('2026-11-20')} · Next`);
  await path.getByRole('button', { name: 'New milestone' }).click();
  await path.getByRole('textbox', { name: 'Milestone', exact: true }).fill('Read twenty books');
  await path.getByLabel('Milestone date').fill('2026-12-31');
  await path.getByRole('button', { name: 'Add milestone', exact: true }).click();
  await expect(path.locator('[data-yours-milestone]')).toHaveCount(3);
  expect(await path.locator('[data-yours-milestone]').evaluateAll(rows => rows.map(row => row.textContent)))
    .toEqual([`✓ Finish the Earthsea series · ${day('2026-09-30')} · Reached`, `Join a book club · ${day('2026-11-20')} · Next`,
      `Read twenty books · ${day('2026-12-31')}`]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// A server that keeps no milestones gets no Path to add one on.
test('a pursuit\'s page from a server without milestones shows no Path', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/asset/read-books`);
  await expect(page.locator('[data-recued-yours] [data-yours-pursuit-history]')).toBeVisible();
  await expect(page.locator('[data-recued-yours] [data-yours-pursuit-path]')).toHaveCount(0);
});

// An older server sends no tasks: the page has no Tasks section.
test('a pursuit\'s page from a server that sends no tasks shows no Tasks section', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/asset/read-books`);
  await expect(page.locator('[data-recued-yours] [data-yours-pursuit-history]')).toBeVisible();
  await expect(page.locator('[data-recued-yours] [data-yours-pursuit-tasks]')).toHaveCount(0);
});

test('Desktop Pursuits adds a child to the selected goal and restores the filtered outline on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const address = `${HARNESS_URL}?yours=demo&closing_days=1&with_pursuit_type=1&yours_pursuit_workspace=1#yours/pursuits`;
  await page.goto(address);
  const route = page.locator('[data-recued-yours]');
  const outline = route.getByRole('group', { name: 'Pursuit outline' });
  const preview = route.getByRole('region', { name: 'Pursuit preview' });
  const sphere = route.getByRole('combobox', { name: 'Sphere on this page' });
  await sphere.selectOption('unsorted');
  await expect(outline.getByRole('button', { name: 'Learn guitar' })).toHaveCount(0);
  const books = outline.getByRole('button', { name: 'Read more books', exact: true });
  await books.scrollIntoViewIfNeeded();
  await books.press('Enter');
  await expect(preview.getByRole('heading', { name: 'Read more books' })).toBeVisible();
  await expect(preview).toContainText('2 books');
  await expect(preview).toContainText('Target date');
  await expect(preview).toContainText('Last worked on');

  const form = route.locator('[data-yours-editor]');
  const edit = preview.getByRole('button', { name: 'Edit Read more books', exact: true });
  await edit.press('Enter');
  await form.getByLabel('Progress (optional)').fill('3');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(edit).toBeFocused();
  await expect(preview).toContainText('3 books');

  await preview.getByLabel('More actions for Read more books', { exact: true }).press('Enter');
  const addPart = preview.getByRole('button', { name: 'Add a part to Read more books' });
  await addPart.press('Enter');
  await expect(form.getByLabel('Part of (optional)')).toHaveValue('read-books');
  await form.getByLabel('What you are working toward').fill('Finish the chapter');
  await form.getByRole('button', { name: 'Add pursuit', exact: true }).click();
  const chapter = outline.getByRole('button', { name: 'Finish the chapter', exact: true });
  await expect(chapter).toHaveAccessibleDescription('Part of Read more books');
  await expect(addPart).toBeFocused();
  await expect(books).toHaveAttribute('aria-current', 'true');

  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
  const refresh = route.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click();
  await expect(route.getByRole('button', { name: 'Refreshing…', exact: true })).toBeDisabled();
  await books.press('ArrowDown');
  await expect(chapter).toBeFocused();
  await expect(preview.getByRole('heading', { name: 'Finish the chapter' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(refresh).toBeEnabled();
  await expect(chapter).toBeFocused();
  await expect(chapter).toHaveAttribute('aria-current', 'true');

  const readScroll = () => outline.evaluate(node => ({ outline: node.scrollTop, top: node.getBoundingClientRect().top }));
  const open = preview.getByRole('link', { name: 'Open pursuit', exact: true });
  await open.scrollIntoViewIfNeeded();
  const scroll = await readScroll();
  expect(scroll.outline).toBeGreaterThan(0);
  await open.press('Enter');
  await expect(page).toHaveURL(/#yours\/asset\/new-\d+$/u);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(route.getByRole('heading', { name: 'Finish the chapter', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(sphere).toHaveValue('unsorted');
  await expect(chapter).toBeFocused();
  await expect(chapter).toHaveAttribute('aria-current', 'true');
  await expect(preview.getByRole('heading', { name: 'Finish the chapter' })).toBeVisible();
  await expect.poll(async () => (await readScroll()).outline).toBe(scroll.outline);
  await expect.poll(async () => Math.abs((await readScroll()).top - scroll.top)).toBeLessThan(1);
});

test('Desktop Pursuits follows the selected goal into Ended and back to active', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/pursuits`);
  const route = page.locator('[data-recued-yours]');
  const outline = route.getByRole('group', { name: 'Pursuit outline' });
  const preview = route.getByRole('region', { name: 'Pursuit preview' });
  const guitar = outline.getByRole('button', { name: 'Learn guitar', exact: true });
  await guitar.press('Enter');
  await preview.getByLabel('More actions for Learn guitar', { exact: true }).press('Enter');
  await preview.getByRole('button', { name: 'Reached', exact: true }).press('Enter');
  const ended = route.getByRole('button', { name: 'Ended · 1', exact: true });
  await expect(ended).toHaveAttribute('aria-pressed', 'true');
  await expect(guitar).toBeFocused();
  await expect(preview).toContainText('Reached');

  await preview.getByRole('link', { name: 'Open pursuit', exact: true }).press('Enter');
  await route.getByRole('link', { name: 'Back to pursuits', exact: true }).click();
  await expect(ended).toHaveAttribute('aria-pressed', 'true');
  await expect(guitar).toBeFocused();
  await preview.getByRole('button', { name: 'Bring back Learn guitar', exact: true }).press('Enter');
  await expect(ended).toHaveCount(0);
  await expect(guitar).toBeFocused();
  await expect(guitar).toHaveAttribute('aria-current', 'true');
  await expect(preview.getByRole('button', { name: 'Edit Learn guitar', exact: true })).toBeVisible();
});

test.describe('Short phone Pursuits', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true });

  test('Returns to the filtered outline and the exact active or ended pursuit after either Back path', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    const address = `${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&pursuit_history=1&milestones=1&settle_reads=1#yours/pursuits`;
    await page.goto(address);
    const route = page.locator('[data-recued-yours]');
    const outline = route.getByRole('group', { name: 'Pursuit outline' });
    const preview = route.getByRole('region', { name: 'Pursuit preview' });
    const scrollHost = page.locator('[data-recued-webclient-content]');
    const sphere = route.getByRole('combobox', { name: 'Sphere on this page', exact: true });
    const books = outline.getByRole('button', { name: 'Read more books', exact: true });
    const close = preview.getByRole('button', { name: 'Back to pursuits', exact: true });
    const open = preview.getByRole('link', { name: 'Open pursuit', exact: true });
    await sphere.selectOption('unsorted');
    await expect(outline.getByRole('button', { name: 'Learn guitar', exact: true })).toHaveCount(0);
    await expect(outline.getByRole('button', { name: 'Read the classics', exact: true })).toHaveAccessibleDescription('Part of Read more books');
    await books.scrollIntoViewIfNeeded();
    const position = await scrollHost.evaluate(element => element.scrollTop);
    expect(position).toBeGreaterThan(0);
    await books.tap();
    await expect(outline).toBeHidden();
    const reading = preview.getByRole('heading', { name: 'Read more books', exact: true });
    await expect(reading).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.tap();
    await expect(page).toHaveURL(/#yours\/asset\/read-books$/u);
    await expect(route.getByRole('heading', { name: 'Read more books', exact: true, level: 2 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(address);
    await expect(reading).toBeFocused();
    await close.tap();
    await expect(sphere).toHaveValue('unsorted');
    await expect(books).toBeFocused();
    await expect(books).toBeInViewport({ ratio: 1 });
    await expect(scrollHost).toHaveJSProperty('scrollTop', position);

    const ended = route.getByRole('button', { name: 'Ended · 1', exact: true });
    await ended.tap();
    await expect(ended).toHaveAttribute('aria-pressed', 'true');
    await expect(books).toHaveCount(0);
    const series = outline.getByRole('button', { name: 'Finish the Earthsea series', exact: true });
    await series.tap();
    const seriesTitle = preview.getByRole('heading', { name: 'Finish the Earthsea series', exact: true });
    await expect(seriesTitle).toBeFocused();
    await expect(preview.getByRole('button', { name: 'Bring back Finish the Earthsea series', exact: true })).toBeInViewport({ ratio: 1 });
    await open.tap();
    await expect(page).toHaveURL(/#yours\/asset\/m-series$/u);
    await route.getByRole('link', { name: 'Back to pursuits', exact: true }).tap();
    await expect(seriesTitle).toBeFocused();
    await close.tap();
    await expect(sphere).toHaveValue('unsorted');
    await expect(ended).toHaveAttribute('aria-pressed', 'true');
    await expect(series).toBeFocused();
    await expect(series).toBeInViewport({ ratio: 1 });
  });
});

test('Pursuits Back reveals the exact focused goal after widening from a narrow review', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const address = `${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&settle_reads=1#yours/pursuits`;
  await page.goto(address);
  const route = page.locator('[data-recued-yours]');
  const outline = route.getByRole('group', { name: 'Pursuit outline' });
  const preview = route.getByRole('region', { name: 'Pursuit preview' });
  const row = outline.getByRole('button', { name: 'Read more books', exact: true });
  await row.press('Enter');
  await preview.getByRole('link', { name: 'Open pursuit', exact: true }).press('Enter');
  await expect(route.getByRole('heading', { name: 'Read more books', exact: true, level: 2 })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(preview.getByRole('heading', { name: 'Read more books', exact: true })).toBeVisible();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 390, height: 620 });
  await expect(outline).toBeHidden();
  await expect(preview.getByRole('button', { name: 'Back to pursuits', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });
});

test('Editing a pursuit keeps the draft across resizing and a failed save, and returns focus on exit', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const now = new Date('2026-11-24T18:00:00Z');
  await page.clock.setFixedTime(now);
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_fail_once=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const edit = route.getByRole('button', { name: 'Edit pursuit', exact: true });
  const form = route.locator('[data-yours-editor]');
  const name = form.getByLabel('What you are working toward', { exact: true });
  const where = form.getByLabel('Where I am (optional)', { exact: true });
  const progress = form.getByLabel('Progress (optional)', { exact: true });
  const unit = form.getByLabel('Counted in', { exact: true });
  const target = form.getByLabel('Target date (optional)', { exact: true });
  const evening = form.getByRole('checkbox', { name: 'Ask me in the evening', exact: true });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const writes = () => page.evaluate(() => window.__assetFactWrites);

  await edit.press('Enter');
  await expect(name).toBeFocused();
  await where.fill('A note to discard');
  page.once('dialog', dialog => dialog.accept());
  await form.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(edit).toBeFocused();
  expect(await writes()).toEqual([]);

  await edit.press('Enter');
  await expect(where).toHaveValue('Halfway through the second book');
  const draft = 'Finished the third book.';
  await where.fill(draft);
  await progress.fill('3');
  await target.fill('2027-01-15');
  await evening.check();
  await where.focus();
  await where.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(9, 18));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(where).toBeFocused();
    await expect(where).toHaveValue(draft);
    expect(await where.evaluate(node => {
      const input = node as HTMLTextAreaElement;
      return [input.selectionStart, input.selectionEnd];
    })).toEqual([9, 18]);
  }

  await page.setViewportSize({ width: 1280, height: 560 });
  await page.keyboard.press('Tab');
  await expect(progress).toBeFocused();
  await expect.poll(() => progress.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.ownerDocument.elementFromPoint(x + width / 2, y + height / 2) === node;
  })).toBe(true);

  await save.press('Enter');
  await expect(unit).toBeFocused();
  await expect(unit).toHaveAttribute('aria-invalid', 'true');
  expect(await writes()).toEqual([]);
  await unit.fill('books');
  await save.press('Enter');
  await expect(route.getByRole('alert')).toContainText('fixture write is unavailable');
  await expect(save).toBeFocused();
  await expect(where).toHaveValue(draft);
  await expect(target).toHaveValue('2027-01-15');
  await expect(evening).toBeChecked();

  await save.press('Enter');
  await expect(edit).toBeFocused();
  await expect(route.locator('[data-yours-pursuit-facts]')).toContainText(draft);
  const write = { action: 'asset.update', id: 'read-books', patch: {
    attributes: { where_i_am: draft }, readings: { progress: { value: 3, unit: 'books', as_of: now.getTime(), evidence: [] } },
    dates: { target_on: '2027-01-15' }, settings: { evening: true },
  }, expected_progress: null };
  expect(await writes()).toEqual([write, write]);
});

test('Desktop pursuit history preserves the selected episode through correction and Hide, then returns to its outline row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&pursuit_tasks=1#yours/pursuits`);
  const route = page.locator('[data-recued-yours]');
  const sphere = route.getByRole('combobox', { name: 'Sphere on this page' });
  const books = route.getByRole('group', { name: 'Pursuit outline' }).getByRole('button', { name: 'Read more books', exact: true });
  const preview = route.getByRole('region', { name: 'Pursuit preview' });
  await sphere.selectOption('unsorted');
  await books.press('Enter');
  await preview.getByRole('link', { name: 'Open pursuit', exact: true }).press('Enter');
  const history = route.getByRole('region', { name: 'History', exact: true });
  const summary = route.locator('[data-yours-pursuit-facts]');
  await expect(history).toBeVisible();
  await expect(summary).toContainText('2 books');
  await expect(history.locator('p.yours-muted').first()).toHaveText(`Last worked on ${new Date(2026, 9, 16, 12).toLocaleDateString(undefined,
    { month: 'short', day: 'numeric', year: 'numeric' })} · 2 days in the last 30`);
  const records = history.locator('[data-yours-cited-episode]');
  const titles = records.getByRole('heading', { level: 3 });
  await expect(titles).toHaveText(['Read 40 pages', 'No reading', 'Read 30 pages', 'Read a chapter']);
  await expect(history.locator('[data-yours-cited-episode="books-15"]')).toContainText('Skipped · your record');
  // Its evidence is this pursuit, so its card links nowhere: it is already here.
  await expect(history.locator('[data-yours-evidence]')).toHaveCount(0);
  const newest = history.locator('[data-yours-cited-episode="books-16"]');
  const correct = newest.getByRole('button', { name: 'Correct', exact: true });
  await correct.press('Enter');
  const form = route.locator('[data-yours-editor]');
  const title = form.getByLabel('What happened', { exact: true });
  await expect(title).toHaveValue('Read 40 pages');
  await title.fill('Read 42 pages');
  await form.getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(correct).toBeFocused();
  await expect(newest.getByRole('heading', { name: 'Read 42 pages', exact: true })).toBeVisible();
  await expect(titles).toHaveText(['Read 42 pages', 'No reading', 'Read 30 pages', 'Read a chapter']);
  await newest.getByRole('button', { name: 'Hide', exact: true }).press('Enter');
  await expect(newest).toHaveCount(0);
  await expect(titles).toHaveText(['No reading', 'Read 30 pages', 'Read a chapter']);
  await expect(history.locator('p.yours-muted').first()).toHaveText(`Last worked on ${new Date(2026, 9, 10, 12).toLocaleDateString(undefined,
    { month: 'short', day: 'numeric', year: 'numeric' })} · 1 day in the last 30`);
  await expect(summary).toContainText('2 books');
  await route.getByRole('link', { name: 'Back to pursuits', exact: true }).press('Enter');
  await expect(sphere).toHaveValue('unsorted');
  await expect(books).toBeFocused();
  await expect(books).toHaveAttribute('aria-current', 'true');
  await expect(preview.getByRole('heading', { name: 'Read more books', exact: true })).toBeVisible();
});

test('Pursuit progress keeps its open menu and active action across resizing and saves to the same reading', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.clock.setFixedTime(new Date('2026-11-27T09:00:00Z'));
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&pursuit_tasks=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const summary = route.locator('[data-yours-pursuit-facts]');
  const progress = route.locator('[data-yours-reading="progress"]');
  const more = progress.getByLabel('More actions for Progress reading', { exact: true });
  const addEvidence = progress.getByRole('button', { name: 'Add evidence', exact: true });
  const update = progress.getByRole('button', { name: 'Update reading', exact: true });
  await expect(summary).toContainText('2 books');
  await more.press('Enter');
  for (const viewport of [{ width: 390, height: 844 }, { width: 280, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(more).toBeFocused();
    await expect(addEvidence).toBeVisible();
    await expect.poll(() => route.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await more.press('Escape');
  await update.press('Enter');
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Value', { exact: true }).fill('3');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-11-25T17:05');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('3');
  await form.getByRole('button', { name: 'Save reading', exact: true }).press('Enter');
  await expect(update).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(update).toBeFocused();
  await expect(summary).toContainText('3 books');
  const observed = await page.evaluate(() => new Date(2026, 10, 25, 17, 5).getTime());
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{
    action: 'asset.observation.record', id: 'read-books', expected: { field: 'progress' }, patch: { readings: { progress: { value: 3, unit: 'books', as_of: observed, evidence: [] } } },
  }]);
});

test('a pursuit never recorded says so, and a server older than the slice shows no history at all', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1#yours/asset/guitar`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[data-yours-pursuit-history]')).toContainText('Nothing recorded yet. What you tell Close the day about it is kept here.');
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_pursuit_workspace=1&yours_without_pursuit_activity=1#yours/asset/read-books`);
  await expect(route.locator('[data-yours-pursuit-facts]')).toContainText('2 books');
  await expect(route.locator('[data-yours-pursuit-history]')).toHaveCount(0);
});

test('A pursuit keeps both drafts through an update, a task completion and a return from its milestone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days&milestones&pursuit_tasks&yours_pursuit_workspace&pursuit_pace#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const milestone = route.getByRole('textbox', { name: 'Milestone', exact: true });
  const date = route.getByLabel('Milestone date');
  const task = route.getByRole('textbox', { name: 'Add a task for it' });
  const club = route.getByRole('link', { name: 'Join a book club', exact: true });
  await expect(route.getByText('2 of 12 books', { exact: true })).toBeInViewport();
  await task.fill('Choose a book');
  await route.getByRole('button', { name: 'Add task', exact: true }).click();
  await expect(route.getByText('Choose a book', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'New milestone' }).click();
  await date.fill('2026-12-17');
  await milestone.fill('Read ten books');
  await milestone.evaluate((node: HTMLInputElement) => node.setSelectionRange(5, 8));
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event',
    event: { kind: 'warehouse', collection: 'mail', op: 'insert', id: 'mail-update', cursor: Date.now() + 10_000 } }));
  await expect(route.getByText('Updates are available.', { exact: false })).toBeVisible();
  await expect(milestone).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(milestone).toBeFocused();
  expect(await milestone.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([5, 8]);
  await task.fill('Visit the library');
  await route.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(task).toBeFocused();
  await expect(date).toHaveValue('2026-12-17');
  await expect(milestone).toHaveValue('Read ten books');
  await club.click();
  await expect(route.getByRole('heading', { name: 'Join a book club', exact: true })).toBeVisible();
  await expect(task).toHaveValue('');
  await route.getByRole('link', { name: 'Back to pursuit', exact: true }).click();
  await expect(club).toBeFocused();
  await expect(task).toHaveValue('Visit the library');
  await expect(date).toHaveValue('2026-12-17');
  await expect(milestone).toHaveValue('Read ten books');
});

test('A pursuit finds a saved milestone after a timeout and retries an undelivered task exactly once', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days&milestones&pursuit_tasks&pursuit_miss_task&pursuit_lose_milestone#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const task = route.getByRole('textbox', { name: 'Add a task for it' });
  const milestone = route.getByRole('textbox', { name: 'Milestone', exact: true });
  await milestone.fill('Finish the shortlist');
  await milestone.press('Enter');
  await expect(route.getByRole('link', { name: 'Finish the shortlist', exact: true })).toHaveCount(1);
  await expect(milestone).toHaveValue('');
  await task.fill('Return a book');
  await task.press('Enter');
  await expect(route.getByText(/hasn’t appeared yet/)).toBeVisible();
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await route.getByRole('button', { name: 'Retry task', exact: true }).click();
  const rows = route.locator('[data-yours-pursuit-task]').filter({ hasText: 'Return a book' });
  await expect(rows).toHaveCount(1);
  await task.fill('Return a book');
  await task.press('Enter');
  await expect(rows).toHaveCount(2);
  const keys = await page.evaluate(() => (globalThis as { __pursuitTaskWrites?: { idempotency_key: string }[] }).__pursuitTaskWrites!.map(row => row.idempotency_key));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[1]);
});
