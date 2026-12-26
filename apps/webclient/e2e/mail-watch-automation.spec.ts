/** D-410 slice 12a, part 4 — a reply watch given to its mailbox's AI automation (ruling 29): offered on the watch's start
 *  only where an automation would follow it up, and only for one person; taken back, or given again, on the watch's
 *  page. The real watch service and its handlers answer, over encrypted watches. */
import { expect, test, type Page } from '@playwright/test';
import { openMailActions } from './helpers/mail-compose.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installMailFollowUpFixture } from './helpers/mail-follow-up-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Tokyo' });
const ui = (page: Page) => page.locator('dialog[data-mail-reply-watches]');
const trigger = (page: Page) => page.getByRole('article', { name: 'Email message', exact: true })
  .getByRole('button', { name: 'Follow up if no reply', exact: true });
const open = async (page: Page, automation?: string) => {
  const f = await installMailFollowUpFixture(page, automation !== undefined ? { automation } : {});
  await page.goto(`${HARNESS_URL}?journey=verification&review_clock=browser#data/mail/record/work/sent-1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await openMailActions(page); await trigger(page).click();
  return f;
};

test('given to the automation at its start, for one person, and taken back on its page', async ({ page }) => {
  const f = await open(page, 'Front desk');
  try {
    const give = ui(page).getByRole('checkbox', { name: /^Let Front desk follow it up/ });
    // The email went to Alex and Copy: until one is chosen, it can follow nobody.
    await expect(give).not.toBeChecked(); await expect(give).toBeDisabled();
    await expect(ui(page)).toContainText('Front desk follows up one person: choose who you are waiting for.');
    const waiting = ui(page).getByRole('combobox', { name: 'Waiting for' });
    await waiting.selectOption('alex@example.test');
    await expect(give).toBeEnabled(); await expect(give).not.toBeChecked();
    await expect(ui(page)).toContainText('Off, Recued saves a follow-up draft for you to review at your check time.');
    await give.check();
    await expect(ui(page)).toContainText('If nobody replies, Front desk sends up to 2 short follow-ups in your voice');
    // Waiting for anyone again: unticked, and held.
    await waiting.selectOption({ label: 'Anyone on To/Cc' });
    await expect(give).not.toBeChecked(); await expect(give).toBeDisabled();
    await waiting.selectOption('alex@example.test'); await give.check();
    await ui(page).getByRole('button', { name: 'In 1 hour', exact: true }).click();
    await ui(page).getByRole('button', { name: 'Start reply watch', exact: true }).click();
    await expect(ui(page).getByRole('status')).toHaveText('Waiting for a reply');
    const watch = (await f.service.list()).watches[0]!;
    expect(watch).toMatchObject({ automation_follows_up: true, waiting_for: { address: 'alex@example.test' } });
    // On its page: given; taken back there, and given again, the box keeping the focus.
    const kept = ui(page).getByRole('checkbox', { name: /^Let Front desk follow it up/ });
    await expect(kept).toBeChecked();
    await kept.uncheck();
    await expect(kept).not.toBeChecked(); await expect(kept).toBeEnabled(); await expect(kept).toBeFocused();
    expect(f.store.automationIds()).toEqual([]);
    await kept.check();
    await expect(kept).toBeChecked(); await expect(kept).toBeFocused();
    expect(f.store.automationIds()).toEqual([watch.id]);
    // Opened from its link, nothing names the automation: the switch shows while it is given, and stays once taken back.
    await ui(page).getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(hash => window.__app.setHash(hash), `#mail/reply-watch/${watch.id}`);
    const linked = ui(page).getByRole('checkbox', { name: /^Let your AI automation follow it up/ });
    await expect(linked).toBeChecked();
    await linked.uncheck();
    await expect(linked).not.toBeChecked(); await expect(linked).toBeFocused();
    expect(f.store.automationIds()).toEqual([]);
    await linked.check(); await expect(linked).toBeChecked();
    expect(f.store.automationIds()).toEqual([watch.id]);
  } finally { f.dispose(); }
});

test('each choice stands to the left of its own words, and what it does stands under them', async ({ page }) => {
  const f = await open(page, 'Front desk');
  try {
    await expect(ui(page).getByRole('checkbox', { name: /^Let Front desk follow it up/ })).toBeVisible();
    const choices = await ui(page).locator('label:has(input[type="checkbox"])').evaluateAll(labels => labels.map(label => {
      const box = label.querySelector('input')!.getBoundingClientRect();
      const words = [...label.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!;
      const range = document.createRange(); range.selectNodeContents(words);
      const line = range.getClientRects()[0]!; const hint = label.querySelector('small')?.getBoundingClientRect();
      return { words: words.textContent, atTheLeft: Math.abs(box.left - label.getBoundingClientRect().left) < 1,
        besideTheWords: box.right < line.left && line.left - box.right < 16 && box.top >= line.top && box.bottom <= line.bottom,
        hintUnderTheWords: !hint || Math.abs(hint.left - line.left) < 1 && hint.top >= line.bottom - 1 };
    }));
    expect(choices).toEqual(['Notify me when a reply arrives', 'Prepare a reply in Chat when they reply', 'Let Front desk follow it up']
      .map(words => ({ words, atTheLeft: true, besideTheWords: true, hintUnderTheWords: true })));
  } finally { f.dispose(); }
});

test('where no AI automation would follow it up, the choice is not offered', async ({ page }) => {
  const f = await open(page);
  try {
    await expect(ui(page).getByRole('button', { name: 'Start reply watch', exact: true })).toBeVisible();
    await expect(ui(page).getByRole('checkbox', { name: /follow it up/ })).toHaveCount(0);
  } finally { f.dispose(); }
});
