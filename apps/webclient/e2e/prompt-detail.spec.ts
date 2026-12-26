import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installPromptRecoveryFixture, PROMPT_RECOVERY_NOW as NOW } from './helpers/prompt-recovery-fixture.js';

installFullAppHooks();
test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 390, height: 620 } });

const open = async (page: Page, f: Awaited<ReturnType<typeof installPromptRecoveryFixture>>) => {
  await page.clock.setFixedTime(new Date(NOW));
  const saved = await f.seed({ prompt: 'Review the next collection.\n'.repeat(30) + 'Keep the last order for review.' });
  await page.goto(`${HARNESS_URL}?journey=verification&recipes=installed&server_profiles=multiple&chat=session#automation/schedules/prompt/${saved.schedule_id}`);
  const panel = page.locator('[data-prompt-schedules]');
  const control = (name: string) => panel.getByRole('button', { name, exact: true });
  await expect(control('Pause')).toBeInViewport();
  return { saved, panel, control };
};

test('confirmed schedule changes survive failed refreshes without exposing stale controls', async ({ page }) => {
  const f = await installPromptRecoveryFixture(page);
  try {
    const { saved, panel, control } = await open(page, f);
    await control('Show full request').click();
    await expect(panel.getByText('Keep the last order for review.', { exact: false }).last()).toBeVisible();
    await control('Show less').click();
    f.failNextList();
    await control('Pause').click();
    await expect(panel.getByRole('alert')).toBeInViewport();
    await expect(control('Resume')).toBeEnabled(); await expect(control('Pause')).toHaveCount(0);
    await expect(panel).not.toContainText('Next run');
    f.failNextList();
    await control('Resume').click();
    await expect(control('Pause')).toBeEnabled(); await expect(control('Resume')).toHaveCount(0);
    await expect(panel).toContainText('Next run');
    expect(await f.get(saved.schedule_id)).toMatchObject({ revision: 3, enabled: true });
    await control('Remove').click();
    f.failNextList();
    await control('Remove schedule').click();
    await expect(panel).toContainText('Schedule removed');
    await expect(panel.getByRole('link', { name: 'Open conversation' })).toHaveAttribute('href', '#chat/session/' + saved.session_id);
    await expect(control('Edit')).toHaveCount(0); await expect(control('Run now')).toHaveCount(0);
    await expect(panel.getByRole('alert')).toContainText('interrupted');
    expect(f.scheduleCount()).toBe(0); expect(f.conversationCount()).toBe(1);
    expect(f.calls.filter(call => /^chat\.schedule\.(pause|resume|remove)$/.test(call.method))
      .map(call => call.args.expected_revision)).toEqual([1, 2, 3]);
  } finally { f.dispose(); }
});

test('a timeout before or after dispatch requires a verified read and never replays the change', async ({ page }) => {
  const f = await installPromptRecoveryFixture(page);
  try {
    const { saved, control } = await open(page, f);
    for (const fault of ['not-applied', 'lost', 'wrong-target'] as const) {
      f.nextControl(fault);
      await control(fault === 'wrong-target' ? 'Resume' : 'Pause').click();
      await expect(control('Check schedule')).toBeEnabled();
      await expect(control('Pause')).toHaveCount(0); await expect(control('Resume')).toHaveCount(0);
      await expect(control('Remove')).toHaveCount(0);
      f.failNextList();
      await control('Check schedule').click();
      await expect(page.getByText(/refresh was interrupted/)).toBeVisible();
      await expect(control('Edit')).toHaveCount(0);
      await control('Check schedule').click();
      await expect(control(fault === 'lost' ? 'Resume' : 'Pause')).toBeEnabled();
    }
    expect(await f.get(saved.schedule_id)).toMatchObject({ revision: 3, enabled: true });
    expect(f.calls.filter(call => /^chat\.schedule\.(pause|resume)$/.test(call.method))).toHaveLength(3);
    expect(f.runs()).toBe(0);
  } finally { f.dispose(); }
});
