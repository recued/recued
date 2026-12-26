import { expect, test, type Page } from '@playwright/test';

/** D-343 slice 4 — "Ask me in the evening" on the Pursuit form (D-342 §3): Close the day's evening
 *  message lists a pursuit that has it. What the form saves is read as the Yours editor reads it. */
const evening = (page: Page) => page.getByLabel('Ask me in the evening', { exact: true });
const privacy = (page: Page) => page.getByLabel('Private', { exact: true });
const howOften = (page: Page) => page.getByLabel('How often', { exact: true });
const mount = async (page: Page, settings?: Record<string, unknown>, options?: { days?: boolean; off?: boolean; anchors?: unknown[] }) => {
  await page.goto('/pursuit-evening-harness.html'); await page.waitForFunction(() => window.__pursuit !== undefined);
  await page.evaluate(([value, offered]) => window.__pursuit.mount(value, offered), [settings, options] as const);
};
const saved = (page: Page) => page.evaluate(() => window.__pursuit.read());

test('a new pursuit is not asked about in the evening unless the owner ticks it', async ({ page }) => {
  await mount(page);
  await page.getByLabel('What you are working toward', { exact: true }).fill('Learn Spanish');
  await expect(evening(page)).not.toBeChecked();
  expect(await saved(page)).toEqual({ name: 'Learn Spanish' });
  await evening(page).check();
  expect(await saved(page)).toEqual({ name: 'Learn Spanish', settings: { evening: true } });
  await expect(page.getByText('Close the day lists it in its evening message, so you can say how it went.')).toBeVisible();
});

test('an edit shows the box as saved and sends it when changed, beside Private', async ({ page }) => {
  await mount(page, { evening: true });
  await expect(evening(page)).toBeChecked();
  expect((await saved(page)).settings).toBeUndefined();
  await evening(page).uncheck(); await privacy(page).check();
  expect((await saved(page)).settings).toEqual({ sensitive: true, evening: false });
});

// 2026-11-30 (the owner: "yea build how often, it is a better way for user to see what to expect from model").
test('How often is weekly unless the owner picks another, says what to expect of each, and a new weekly one sends none', async ({ page }) => {
  await mount(page);
  await page.getByLabel('What you are working toward', { exact: true }).fill('Learn piano');
  await expect(howOften(page)).toHaveValue('weekly');
  await expect(page.getByText('A step comes once two weeks have passed since you last did it and since it last came up, and every '
    + 'week as a date gets close. Once Pace says On track, Behind or Far behind, that stands in for its own date: every week while you '
    + 'are behind. Ask me in the evening asks the same way.')).toBeVisible();
  expect(await saved(page)).toEqual({ name: 'Learn piano' });
  await howOften(page).selectOption('daily');
  await expect(page.getByText('A step comes once five of its days have passed since you last did it and since it last came up, two '
    + 'weeks at most. It comes sooner as a date nears, on each of its days at the end. Once Pace says On track, Behind or Far behind, '
    + 'that stands in for its own date: sooner while you are behind. Ask me in the evening asks on the same days.')).toBeVisible();
  expect(await saved(page)).toEqual({ name: 'Learn piano', settings: { how_often: 'daily' } });
});

test('an edit shows How often as saved and sends it when changed', async ({ page }) => {
  await mount(page, { how_often: 'monthly', evening: true });
  await expect(howOften(page)).toHaveValue('monthly');
  await expect(page.getByText('A step comes only once a month has passed since you last did it and since it last came up, '
    + 'and Ask me in the evening asks the same way.')).toBeVisible();
  expect((await saved(page)).settings).toBeUndefined();
  await howOften(page).selectOption('weekly');
  expect((await saved(page)).settings).toEqual({ how_often: 'weekly' });
});

// 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend or
// every x day?") — Days of week, a box a day under How often.
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const day = (page: Page, name: string) => page.getByLabel(name, { exact: true });
test('Days of week starts every day, a new one sends them only when some are left out, Monday first, and none is refused', async ({ page }) => {
  await mount(page);
  await page.getByLabel('What you are working toward', { exact: true }).fill('Long run');
  for (const name of DAYS) await expect(day(page, name)).toBeChecked();
  await expect(page.getByText('It comes up only on the days ticked, and Daily counts only those. A step or the evening\'s question due '
    + 'on another day waits for the next of them.')).toBeVisible();
  expect(await saved(page)).toEqual({ name: 'Long run' });
  for (const name of DAYS.slice(0, 5)) await day(page, name).uncheck();
  expect(await saved(page)).toEqual({ name: 'Long run', settings: { days: ['sat', 'sun'] } });
  await day(page, 'Saturday').uncheck(); await day(page, 'Sunday').uncheck();
  await expect(saved(page)).rejects.toThrow('Tick at least one day.');
});

test('an edit ticks the days as saved, sends them when changed, and every day as none', async ({ page }) => {
  await mount(page, { days: ['sat', 'sun'] });
  await expect(day(page, 'Saturday')).toBeChecked(); await expect(day(page, 'Monday')).not.toBeChecked();
  expect((await saved(page)).settings).toBeUndefined();
  await day(page, 'Friday').check();
  expect((await saved(page)).settings).toEqual({ days: ['fri', 'sat', 'sun'] });
  for (const name of DAYS.slice(0, 4)) await day(page, name).check();
  expect((await saved(page)).settings).toEqual({ days: null });
});

test('a server older than Days of week is offered none, and nothing of them is sent', async ({ page }) => {
  await mount(page, { days: ['sat'] }, { days: false });
  await expect(page.getByText('Days of week')).toHaveCount(0);
  await expect(day(page, 'Saturday')).toHaveCount(0);
  expect((await saved(page)).settings).toBeUndefined();
});

// 2026-12-08 (D-342 §47; the owner: "I think whether a pursuit is off the shelf is entirely up to the user as long as user is
// able to take it off") — How often's Off, and a box for its milestone ideas.
const ideas = (page: Page) => page.getByLabel('Milestone ideas', { exact: true });
test('How often offers Off and says what it means, Milestone ideas starts ticked, and a new one sends each only when changed', async ({ page }) => {
  await mount(page);
  await page.getByLabel('What you are working toward', { exact: true }).fill('Learn piano');
  await expect(howOften(page).locator('option')).toHaveText(['Daily', 'Weekly', 'Monthly', 'Off']);
  await expect(ideas(page)).toBeChecked();
  // 2026-12-16 (D-342 §84 slice 3) — was "A season apart, …".
  await expect(page.getByText('After a few weeks of sessions, your morning suggestions can offer a milestone to look into, such as an exam by a date. '
    + 'None comes while a milestone is on its path, and the next comes at least three months after the last. Untick it for none.')).toBeVisible();
  expect(await saved(page)).toEqual({ name: 'Learn piano' });
  await howOften(page).selectOption('off');
  await expect(page.getByText('Recued does not bring it up: no step in your morning suggestions, and Ask me in the evening does not ask. '
    + 'It stays here for you to record.')).toBeVisible();
  await ideas(page).uncheck();
  expect(await saved(page)).toEqual({ name: 'Learn piano', settings: { how_often: 'off', milestone_ideas: false } });
});

test('an edit shows Off and Milestone ideas as saved, and sends each when changed', async ({ page }) => {
  await mount(page, { how_often: 'off', milestone_ideas: false });
  await expect(howOften(page)).toHaveValue('off');
  await expect(ideas(page)).not.toBeChecked();
  expect((await saved(page)).settings).toBeUndefined();
  await howOften(page).selectOption('weekly'); await ideas(page).check();
  expect((await saved(page)).settings).toEqual({ how_often: 'weekly', milestone_ideas: true });
});

test('a server older than Off is offered neither Off nor Milestone ideas, unless the pursuit is already Off', async ({ page }) => {
  await mount(page, { how_often: 'monthly' }, { off: false });
  await expect(howOften(page).locator('option')).toHaveText(['Daily', 'Weekly', 'Monthly']);
  await expect(ideas(page)).toHaveCount(0);
  expect((await saved(page)).settings).toBeUndefined();
  await mount(page, { how_often: 'off' }, { off: false });
  await expect(howOften(page)).toHaveValue('off');
  expect((await saved(page)).settings).toBeUndefined();
});

// 2026-12-08 (D-342 §48; the owner: "if the activity is horse back riding in user's own mansion stable with forest, that two
// hour gap is fillable") — where a pursuit is done.
const where = (page: Page) => page.getByLabel('Where you do it (optional)', { exact: true });
test('Where you do it is empty for a new pursuit, says what it is for, and is sent as its place only when given', async ({ page }) => {
  await mount(page);
  await page.getByLabel('What you are working toward', { exact: true }).fill('Horse riding');
  await expect(where(page)).toHaveValue('');
  await expect(page.getByText('Such as at home, or a riding school 40 minutes away: your morning suggestions can then allow for the way there.')).toBeVisible();
  expect(await saved(page)).toEqual({ name: 'Horse riding' });
  await where(page).fill("Oakfield Riding School, 40 minutes' drive");
  expect(await saved(page)).toEqual({ name: 'Horse riding', anchors: [{ kind: 'place', name: "Oakfield Riding School, 40 minutes' drive" }] });
});

test('an edit shows its place and sends a new one in its stead', async ({ page }) => {
  await mount(page, {}, { anchors: [{ kind: 'place', name: 'At home: our stable' }] });
  await expect(where(page)).toHaveValue('At home: our stable');
  await where(page).fill('Oakfield Riding School');
  expect((await saved(page)).anchors).toEqual([{ kind: 'place', name: 'Oakfield Riding School' }]);
});
