/** D-419 — a goal in the app: set by hand, looked over and started; its page, with its number, what waits for the owner, its
 *  automations and the work Recued does on it itself; its line at the top of Automation's Overview; and which goal an
 *  approval serves. The server's own goal service answers (`helpers/goals-fixture.ts`). */
import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { untilRead } from './helpers/second-click.js';
import { BRIEF, goalDay, heldReminder, OWED_GOAL, REMIND, setupGoals, SIGNED_GOAL } from './helpers/goals-fixture.js';
import { HIDDEN_SECRET_VALUE, GOAL_END_TOOL, GOAL_KEEP_TOOL, GOAL_LOOK_UP_TOOL, GOAL_RECORD_TOOL, GOAL_TASK_TOOL } from '@recued/contracts';

installFullAppHooks();

const NOW = goalDay('2027-01-05');
const open = async (page: Page, hash: string, query = ''): Promise<void> => {
  await page.goto(`${HARNESS_URL}?automation=rules&review_clock=browser${query}${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};
/** Where one of the owner's emails opens in the app: what a result of a goal's may link. */
const EMAIL = '#data/mail/record/work/mail%3A0123456789abcdef0123456789abcdef';
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const goalPage = (page: Page) => page.locator('[data-goal-page]');

test('open quotes suggest an editable goal on Automation without starting it or turning on AI', async ({ page }) => {
  const recipe_id = 'quotes-won-in-period', measure = 'Quotes won';
  const fx = await setupGoals(page, NOW, {
    numbers: [{ recipe_id, name: 'Quotes won in a period', measure, takes_date: true,
      settings: [{ key: 'from_day', label: 'Count wins from', type: 'date', required: true }] }],
    opportunities: { actions: [], ideas: [{ kind: 'quotes', reason: '3 open quotes worth 6,000 USD. 2 won this month.',
      words: 'Win more quotes this month', number: { kind: 'recipe', recipe_id, measure, config: { from_day: '2027-01-01' } },
      target: { way: 'up', value: 3 }, target_on: '2027-01-31' }] },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation');
  const suggested = page.getByRole('list', { name: 'Suggested goals' });
  await expect(suggested).toContainText('3 open quotes worth 6,000 USD. 2 won this month.');
  expect(await fits(page)).toBe(true);
  await suggested.getByRole('link', { name: 'Set a goal for quotes' }).click();
  await expect(page.getByLabel('What do you want to reach?')).toHaveValue('Win more quotes this month');
  await expect(page.getByLabel('Count wins from')).toHaveValue('2027-01-01');
  await expect(page.getByLabel('By the end of')).toHaveValue('2027-01-31');
  await expect(page.getByLabel('This number')).toHaveValue('3');
  await expect(page.getByRole('radio', { name: 'It only watches' })).toBeChecked();
  expect(fx.calls.some(one => one.method === 'goals.save')).toBe(false);
  await page.getByLabel('This number').fill('4');
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();
  await expect(goalPage(page)).toContainText('Not started yet.');
  expect(fx.calls.find(one => one.method === 'goals.save')?.args.draft).toMatchObject({
    target: { value: 4, way: 'up' }, number: { recipe_id, measure, config: { from_day: '2027-01-01' } },
  });
  expect(fx.calls.some(one => one.method === 'goals.start')).toBe(false);
});

test('a document goal keeps a zero target, and an old link cannot start it again', async ({ page }) => {
  const recipe_id = 'documents-to-confirm', measure = 'Documents to confirm';
  const ideas = [{ kind: 'documents' as const, reason: '2 documents to confirm for 1 client.',
    words: 'Confirm every document on open client requests', number: { kind: 'recipe' as const, recipe_id, measure, config: {} },
    target: { way: 'down' as const, value: 0 }, target_on: '2027-01-12' }];
  const fx = await setupGoals(page, NOW, { opportunities: { ideas, actions: [] },
    numbers: [{ recipe_id, name: 'Documents to confirm', measure, takes_date: false, settings: [] }] });
  await open(page, '#automation');
  await page.getByRole('link', { name: 'Set a goal for client documents' }).click();
  await expect(page.getByLabel('It has to go')).toHaveValue('down');
  await expect(page.getByLabel('This number')).toHaveValue('0');
  await expect(page.getByLabel('By the end of')).toHaveValue('2027-01-12');
  ideas.length = 0;
  await page.reload();
  await expect(page.getByText('This suggestion is no longer available.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to Overview' }).click();
  await expect(page.getByRole('link', { name: 'Set a goal', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Suggested goals' })).toHaveCount(0);
  expect(fx.calls.some(one => one.method === 'goals.save' || one.method === 'goals.start')).toBe(false);
});

test('Today shows only client work to act on, opens the exact record and prepares a reminder without sending it', async ({ page }) => {
  const incarnation = 'a'.repeat(32);
  const reminder = { kind: 'remind' as const, label: 'Ana Ruiz', detail: 'Mortgage · 1 missing document', id: 'ana', incarnation,
    recipient: 'ana@example.test', documents: ['Payslip'] };
  const fx = await setupGoals(page, NOW, { opportunities: { ideas: [], actions: [
    { kind: 'review', label: 'Ana Ruiz', detail: 'Mortgage · Passport', id: 'passport', incarnation },
    reminder,
    { kind: 'quote', label: 'Lee', detail: 'Build · Expires 2027-01-07', id: 'build', incarnation },
  ] } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '#today', '&data=today');
  const work = page.getByRole('region', { name: 'Client work' });
  await expect(work).toBeVisible();
  const sphere = page.getByRole('combobox', { name: 'Today sphere' });
  await sphere.selectOption('personal');
  await expect(work).toHaveCount(0);
  await sphere.selectOption('professional');
  await work.getByText('1 quote expires within two days').click();
  await expect(work.getByRole('link', { name: /Review quote for Lee/ })).toHaveAttribute('href', '#data/records/recued-core/quote-pipeline/quote/build/incarnation/' + incarnation);
  await page.setViewportSize({ width: 390, height: 844 });
  await work.getByText('1 request needs a reminder').click();
  await work.getByRole('button', { name: /Prepare reminder for Ana Ruiz/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Chase the missing documents' });
  await expect(dialog).toContainText('Prefilled from Today for Ana Ruiz (ana@example.test) · Mortgage · 1 missing document · Payslip');
  await expect(dialog.getByRole('button', { name: 'Send reminder' })).toBeVisible();
  expect(JSON.parse(await dialog.locator('[data-recued-run-modal-config]').inputValue())).toEqual({ request_id: 'ana' });
  expect(fx.calls.some(one => one.method === 'execute')).toBe(false);
  // A correction to the recipient must invalidate the open form, even with the same request and missing count.
  reminder.recipient = 'other@example.test';
  await dialog.getByLabel('Sender account').fill('work');
  await dialog.getByRole('button', { name: 'Send reminder' }).click();
  await expect(dialog).toContainText('This request changed.');
  expect(fx.calls.some(one => one.method === 'execute')).toBe(false);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await work.getByText('1 document awaits your review').click();
  expect(await fits(page)).toBe(true);
  expect(fx.calls.filter(one => one.method.startsWith('goals.')).every(one =>
    one.method === 'goals.opportunities' && one.args.view === 'today')).toBe(true);
  await work.getByRole('link', { name: /Review file for Ana Ruiz.*Passport/ }).click();
  await expect(page).toHaveURL(/#data\/records\/recued-core\/client-document-intake\/required_doc\/passport\/incarnation\/a{32}$/u);
});

test('an example opens Chat with its sentence ready to change, and sends nothing', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation');
  const examples = page.getByRole('group', { name: 'Say it in Chat.' });
  await expect(examples.getByRole('button')).toHaveCount(3);
  expect(await fits(page)).toBe(true);
  await examples.getByRole('button', { name: 'Win new customers' }).click();
  await expect(page).toHaveURL(/#chat\/new$/u);
  const box = page.locator('[data-recued-chat-route-input]');
  await expect(box).toHaveValue('Set a goal: 10 new customers by the end of April. I have 2 so far.');
  await expect(box).toBeFocused();
  expect(await fits(page)).toBe(true);
  expect(fx.calls.some(one => one.method !== 'goals.list' && one.method !== 'goals.opportunities')).toBe(false);
});

test('a goal is set by hand, looked over with the steps that ask, and started', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation', '&trigger_preapproval=1');
  const goals = page.getByRole('region', { name: 'Goals', exact: true });
  await expect(goals).toContainText('Say what you want to reach, and by when.');
  await goals.getByRole('link', { name: 'Set a goal', exact: true }).click();
  await expect(page).toHaveURL(/#automation\/goals\/new$/u);
  const words = page.getByLabel('What do you want to reach?');
  await expect(words).toBeFocused();
  await words.fill(OWED_GOAL.words);

  // The number: its recipe's own settings, and what it is today before anything starts.
  const number = page.getByLabel('Which number');
  await number.focus();
  await number.selectOption({ label: 'Still owed, from What clients owe by a day' });
  await expect(number).toBeFocused();
  await expect(page.getByLabel('Currency')).toHaveValue('EUR');
  await page.getByRole('button', { name: 'See what it is today', exact: true }).click();
  await expect(page.getByText('Choose the day first: this number counts up to it.')).toBeVisible();
  await expect(page.getByLabel('By the end of')).toBeFocused();
  await page.getByLabel('By the end of').fill('2027-01-31');
  await page.getByRole('button', { name: 'See what it is today', exact: true }).click();
  await expect(page.getByText('It is 3,000 EUR today.')).toBeVisible();
  await page.getByLabel('It has to go').selectOption('down');
  await page.getByLabel('This number').fill('0');

  await page.getByLabel('Add an automation').selectOption({ label: 'Remind clients' });
  await page.getByRole('button', { name: 'Add it', exact: true }).click();
  await expect(page.getByLabel('How it helps (optional)')).toBeFocused();
  await page.keyboard.type('It asks for what is late.');
  // Recued works on a new goal too, unless its owner wants it only watched.
  await expect(page.getByRole('radio', { name: 'It works on it too' })).toBeChecked();
  expect(await fits(page)).toBe(true);
  await page.getByRole('radio', { name: 'It only watches' }).check();
  await expect(page.getByLabel('AI turns a day')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();

  // Its page, before it starts: nothing was read or counted yet.
  await expect(page).toHaveURL(/#automation\/goals\/[0-9a-f-]{36}$/u);
  await expect(page.getByRole('heading', { name: OWED_GOAL.words, exact: true })).toBeFocused();
  await expect(goalPage(page)).toContainText('Not started yet.');
  await expect(goalPage(page)).toContainText('Down to 0 by 31 January.');
  expect(fx.calls.find((call) => call.method === 'goals.save')!.args.draft).toEqual(OWED_GOAL);
  const automation = page.locator('[data-goal-automation="dish:dsh_remind_clients"]');
  await expect(automation.getByRole('link', { name: 'Remind clients', exact: true })).toHaveAttribute('href', '#automation/dishes/dsh_remind_clients');

  // Which steps ask: the panel its own page has.
  await automation.getByText('Which of its steps ask you', { exact: true }).click();
  await automation.getByLabel('Post a note to the team').check();
  await automation.getByRole('button', { name: 'Allow without asking', exact: true }).click();
  await expect(automation).toContainText('Without asking:');

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(goalPage(page)).toContainText('It is at 3,000 EUR, and it is too soon to tell.');
  await expect(goalPage(page)).toContainText('27 days left.');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  await expect(automation).toContainText('No runs since it is in this goal.');
  // What it may do without asking is still open there.
  await expect(automation).toContainText('Without asking:');
  expect(await fits(page)).toBe(true);

  await page.getByRole('link', { name: 'Back to Overview', exact: true }).click();
  await expect(page).toHaveURL(/#automation$/u);
  await expect(goals.getByRole('link', { name: OWED_GOAL.words, exact: true })).toBeVisible();
  await expect(goals).toContainText('Just started');
  expect(await fits(page)).toBe(true);
});

test('a goal counts emails of one kind and starts work when one comes: chosen on its form, shown on its page', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  fx.email('one', { answer: 'yes', client: 'Anna', total: { amount: '250', currency: 'EUR' } });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation/goals/new');
  await page.getByLabel('What do you want to reach?').fill('Ten clients say yes');
  await page.getByRole('radio', { name: 'Recued counts emails' }).check();
  const kind = page.getByRole('combobox', { name: 'Kind of email' }); const when = page.getByRole('combobox', { name: 'Only when' }); const must = page.getByRole('combobox', { name: 'Must be' });
  await expect(when).toHaveCount(0);
  await kind.focus(); await kind.selectOption({ label: 'Quote answers' }); await expect(kind).toBeFocused();
  await expect(page.getByText('What clients say of our quotes.')).toBeVisible();
  // What the owner types stays under their cursor.
  await when.focus(); await when.selectOption({ label: 'Client' }); await expect(when).toBeFocused();
  await page.getByRole('textbox', { name: 'Must be' }).pressSequentially('Anna'); await expect(page.getByRole('textbox', { name: 'Must be' })).toHaveValue('Anna');
  await when.selectOption({ label: 'Answer' }); await expect(must).toHaveValue('');
  await page.getByRole('button', { name: 'See what it is today', exact: true }).click();
  await expect(page.getByText('Choose yes or no.')).toHaveCount(0); await expect(page.locator('[data-goal-tried]')).not.toBeEmpty();
  await must.selectOption({ label: 'Yes' }); await expect(page.locator('[data-goal-tried]')).toBeEmpty();
  await page.getByRole('combobox', { name: 'What it counts' }).selectOption({ label: 'Total, added up' });
  await page.getByLabel('Currency').fill('eur');
  await page.getByRole('button', { name: 'See what it is today', exact: true }).click();
  await expect(page.locator('[data-goal-tried]')).toHaveText('It is 250 EUR today.');
  await page.getByRole('combobox', { name: 'What it counts' }).selectOption({ label: 'How many there are' });
  await expect(page.getByLabel('Currency')).toHaveCount(0); await expect(page.locator('[data-goal-tried]')).toBeEmpty();
  await expect(page.getByLabel('From which day')).toHaveValue('2027-01-05');
  await page.getByLabel('This number').fill('10'); await page.getByLabel('By the end of').fill('2027-01-31');

  // Which emails start its work: one that is taken out again, and one that stays.
  const wakes = page.getByRole('group', { name: 'An email can start its work' });
  await wakes.getByRole('button', { name: 'Choose a kind of email' }).click();
  await expect(wakes.getByRole('combobox', { name: 'Kind of email' })).toBeFocused();
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();
  // The browser says what is missing, and nothing is saved.
  expect(fx.calls.some((call) => call.method === 'goals.save')).toBe(false);
  await wakes.getByRole('button', { name: 'Take out this kind of email' }).click();
  await expect(wakes.getByRole('button', { name: 'Choose a kind of email' })).toBeFocused();
  await page.keyboard.press('Enter');
  await wakes.getByRole('combobox', { name: 'Kind of email' }).selectOption({ label: 'Quote answers' });
  await wakes.getByRole('combobox', { name: 'Only when' }).selectOption({ label: 'Always: any such email' });
  expect(await fits(page)).toBe(true);
  // It reads their mail, or no email starts it.
  await page.getByRole('checkbox', { name: 'Your mail' }).uncheck(); await expect(wakes).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Your mail' }).check(); await expect(wakes.getByRole('combobox', { name: 'Kind of email' })).toHaveValue('custom_quotes');
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();
  await expect(page).toHaveURL(/#automation\/goals\/[0-9a-f-]{36}$/u);
  expect(fx.calls.find((call) => call.method === 'goals.save')!.args.draft).toEqual({
    words: 'Ten clients say yes', number: { kind: 'mail', type: 'custom_quotes', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: '2027-01-05' }, target: { value: 10, way: 'up' }, target_on: '2027-01-31', automations: [],
    work: { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' }, wakes_on: [{ type: 'custom_quotes' }] },
  });

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(goalPage(page)).toContainText('It is at 1, and it is too soon to tell.');
  await expect(goalPage(page)).toContainText('An email can start its work: Quote answers.');
  await goalPage(page).getByText('What it counts (1)').click();
  await expect(goalPage(page).getByRole('link', { name: 'See what was read, 5 January, 10:00' })).toHaveAttribute('href', '#data/mail_fact/thing/mthg_one');
  // One more comes in: it counts, it starts the work, and what the owner has open stays open.
  await fx.at(NOW + 120_000); fx.email('two', { answer: 'yes', client: 'Ben' });
  await expect(goalPage(page).getByText('What it counts (2)')).toBeVisible();
  await expect(goalPage(page).locator('.goal-number').getByRole('link', { name: 'See what was read, 5 January, 10:02' })).toBeVisible();
  await expect(goalPage(page)).toContainText('An email came in: “Quote answers”.');
  expect(await fits(page)).toBe(true);
});

test('a goal that is behind says what waits for a yes, each is answered there, and each approval says the goal', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  const goal = await fx.start(OWED_GOAL, goalDay('2027-01-01'));
  await fx.raise([{ ...heldReminder('ask-acme', 'Acme', goalDay('2027-01-03'), goal), details: [{ label: 'Portal password', value: HIDDEN_SECRET_VALUE }] }, heldReminder('ask-berg', 'Berg', goalDay('2027-01-04'), goal)]);
  fx.service.runEnded('dish:dsh_remind_clients', false, goalDay('2027-01-04', '09:00'));
  for (const day of ['02', '03', '04', '05']) await fx.look(goalDay(`2027-01-${day}`, '08:00'), 2_950);
  await page.setViewportSize({ width: 1280, height: 900 });

  // In Automation's Overview, above the list its filters are of.
  await open(page, '#automation');
  const line = page.locator(`[data-goal-line="${goal.goal_id}"]`);
  await expect(line).toContainText('Behind');
  await expect(line).toContainText('2 steps wait for your yes, the oldest since 3 January.');
  await line.getByRole('link', { name: OWED_GOAL.words, exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`#automation/goals/${goal.goal_id}$`, 'u'));
  await expect(page.locator('.goal-where')).toHaveText(/^It is at 2,950 EUR, and an even pace would be at [\d,.]+ EUR today\. 2 steps wait for your yes, the oldest since 3 January\. 27 days left\.$/u);
  const waits = page.locator('[data-goal-wait]');
  await expect(waits).toHaveCount(2);
  await expect(waits.first()).toContainText('“Remind clients”, since 3 January');
  await expect(waits.first()).toContainText('Send Acme a reminder?');
  // It is this goal's page: the approval does not say so again.
  await expect(waits.first()).not.toContainText('For your goal');
  // What it hides is shown here too, once asked for, and hidden again.
  await waits.first().getByRole('button', { name: 'Show hidden values', exact: true }).click();
  await expect(waits.first()).toContainText('sesame-ask-acme');
  await waits.first().getByRole('button', { name: 'Hide them again', exact: true }).click();
  await expect(waits.first()).not.toContainText('sesame-');
  await waits.first().getByRole('button', { name: 'Approve: Send Acme a reminder?', exact: true }).click();
  await expect(waits).toHaveCount(1);
  await expect(waits.first()).toContainText('Send Berg a reminder?');
  await expect(page.getByRole('heading', { name: '1 step waits for your yes, since 4 January' })).toBeFocused();
  expect(fx.calls.filter((call) => call.method === 'notification.submitAnswer').map((call) => call.args)).toEqual([{ ask_id: 'ask-acme', option_id: 'approve' }]);
  await expect(page.locator('.goal-trail')).toContainText('You said yes: Send Acme a reminder?');

  // Elsewhere, an approval says which goal it serves: in Approvals, and in the tray on every page.
  await page.getByRole('button', { name: /waiting|approval|attention/iu }).first().click();
  const tray = page.locator('[data-recued-attention-gateway-ask-goal]');
  await expect(tray).toHaveText(`For your goal “${goal.words}”`);
  await page.evaluate(() => { location.hash = '#approvals'; });
  const link = page.locator('[data-recued-ask-goal]');
  await expect(link).toHaveText(`For your goal “${goal.words}”`);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`#automation/goals/${goal.goal_id}$`, 'u'));
});

test('an approval answered elsewhere lets the next one move up: a click at that moment answers nothing', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  const goal = await fx.start(OWED_GOAL, goalDay('2027-01-01'));
  await fx.raise([heldReminder('ask-acme', 'Acme', goalDay('2027-01-03'), goal), heldReminder('ask-berg', 'Berg', goalDay('2027-01-04'), goal)]);
  await open(page, `#automation/goals/${goal.goal_id}`);
  const waits = page.locator('[data-goal-wait]');
  await expect(waits).toHaveCount(2);
  const answered = () => fx.calls.filter((call) => call.method === 'notification.submitAnswer').map((call) => call.args['ask_id']);
  await page.evaluate(() => (window as unknown as { __goalsRpc(method: string, args: unknown): Promise<unknown> })
    .__goalsRpc('notification.submitAnswer', { ask_id: 'ask-acme', option_id: 'deny' }));
  await expect(waits).toHaveCount(1);
  const approve = page.getByRole('button', { name: 'Approve: Send Berg a reminder?', exact: true });
  await approve.click();
  await untilRead(page);
  expect(answered()).toEqual(['ask-acme']);
  await approve.click();
  await expect(waits).toHaveCount(0);
  expect(answered()).toEqual(['ask-acme', 'ask-berg']);
});

test('a number only the owner knows is answered on its page', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  const goal = await fx.start(SIGNED_GOAL, goalDay('2027-01-02'), 2);
  await open(page, `#automation/goals/${goal.goal_id}`);
  const answer = page.locator('form[data-goal-answer]');
  await expect(answer.getByRole('heading', { name: 'How many have signed so far?' })).toBeVisible();
  await expect(answer).toContainText('It has waited for your answer since 4 January.');
  await answer.getByLabel('What is the number today?').fill('4');
  // What changes elsewhere while it is typed leaves it alone.
  await fx.look(goalDay('2027-01-05', '09:00'));
  await expect.poll(() => fx.calls.filter((call) => call.method === 'goals.get').length).toBeGreaterThan(1);
  await expect(answer.getByLabel('What is the number today?')).toHaveValue('4');
  await answer.getByRole('button', { name: 'Save it', exact: true }).click();
  await expect(page.locator('.goal-number')).toContainText('From 2 on 2 January, up to 10 by 31 March.');
  await expect(answer).not.toContainText('It has waited');
  await expect(answer.getByLabel('What is the number today?')).toHaveValue('');
  expect(fx.calls.findLast((call) => call.method === 'goals.answer')!.args).toEqual({ goal_id: goal.goal_id, value: 4 });
});

test('a goal is changed under its form without losing what is typed, leaving asks first, and it is ended and deleted', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  const goal = await fx.start(OWED_GOAL, goalDay('2027-01-01'));
  await open(page, `#automation/goals/${goal.goal_id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const words = page.getByLabel('What do you want to reach?');
  await expect(words).toBeFocused();
  await words.fill('Every invoice paid by 31 January');
  const reads = fx.calls.filter((call) => call.method === 'goals.get').length;
  await fx.look(goalDay('2027-01-05', '09:30'), 2_000);
  await expect.poll(() => fx.calls.filter((call) => call.method === 'goals.get').length).toBeGreaterThan(reads);
  await expect(words).toHaveValue('Every invoice paid by 31 January');
  await expect(page.locator('.goal-body')).toBeHidden();

  // Leaving with it unsaved asks first, in the browser's own box.
  const asked: string[] = [];
  page.on('dialog', async (dialog) => { asked.push(dialog.message()); await dialog.dismiss(); });
  await page.getByRole('link', { name: 'Back to Overview', exact: true }).click();
  await expect.poll(() => asked).toEqual(['Leave without saving your goal?']);
  await expect(page).toHaveURL(new RegExp(`#automation/goals/${goal.goal_id}$`, 'u'));
  await expect(words).toHaveValue('Every invoice paid by 31 January');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Every invoice paid by 31 January', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();

  // An old page's change is refused, and says so.
  await fx.service.end(goal.goal_id, 3);
  await expect(goalPage(page)).toContainText('You ended it on 5 January, at 2,000 EUR. The goal was 0 EUR.');
  await page.getByRole('link', { name: 'Back to Overview', exact: true }).click();
  const ended = page.locator('.goals-ended');
  await expect(ended.getByText('Ended (1)', { exact: true })).toBeVisible();
  await expect(ended.getByRole('link')).toBeHidden();
  await ended.getByText('Ended (1)', { exact: true }).click();
  await ended.getByRole('link', { name: 'Every invoice paid by 31 January' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(goalPage(page)).toContainText('Its automations stay. This cannot be undone.');
  await expect(page.getByRole('button', { name: 'Keep it', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Delete it', exact: true }).click();
  await expect(page).toHaveURL(/#automation(?:\/all)?$/u);
  await expect(page.locator('[data-goal-line]')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Goals', exact: true })).toContainText('Say what you want to reach');
});

test('a goal of last year is started again only once its owner says from when it counts', async ({ page }) => {
  const recipe_id = 'quotes-won-in-period', measure = 'Quotes won';
  const fx = await setupGoals(page, NOW, { opportunities: { ideas: [], actions: [] },
    numbers: [{ recipe_id, name: 'Quotes won in a period', measure, takes_date: true, settings: [{ key: 'from_day', label: 'Count wins from', type: 'date', required: true }] }] });
  fx.state.read = { state: 'read', value: 0, by: 'recipe' };
  const goal = await fx.start({ words: 'Win 12 quotes this year', number: { kind: 'recipe', recipe_id, measure, config: { from_day: '2026-01-01' } },
    target: { value: 12, way: 'up' }, target_on: '2026-12-31', automations: [] }, goalDay('2026-01-01'));
  fx.state.read = { state: 'read', value: 9, by: 'recipe' };
  await fx.look(goalDay('2027-01-01'));
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `#automation/goals/${goal.goal_id}`);
  await page.getByRole('button', { name: 'Set a later day', exact: true }).click();
  await page.getByLabel('By the end of').fill('2027-12-31');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const when = page.getByRole('group', { name: 'You can start it again. From when should it count?' });
  await expect(when.getByRole('radio')).toHaveCount(2);
  await expect(when.getByRole('radio', { checked: true })).toHaveCount(0);
  expect(await fits(page)).toBe(true);
  // The browser itself asks for one of the two first.
  const starts = () => fx.calls.filter((call) => call.method === 'goals.start');
  await page.getByRole('button', { name: 'Start it again', exact: true }).click();
  await expect(when.getByRole('radio', { name: /^Go on from 1 January 2026/u })).toBeFocused();
  expect(starts()).toEqual([]);
  await when.getByRole('radio', { name: /^Count anew from 1 January 2027/u }).check();
  await page.getByRole('button', { name: 'Start it again', exact: true }).click();
  await expect(goalPage(page)).toContainText('You started it, counting anew from 1 January.');
  expect(starts().map((call) => call.args)).toEqual([{ goal_id: goal.goal_id, revision: 4, count_from: '2027-01-01' }]);
});

test('Recued works on a goal too: what it reads and how much, what it prepared, and the owner pausing it and letting it go on', async ({ page, context }) => {
  const fx = await setupGoals(page, NOW);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation/goals/new');
  // Nothing says yet where to look: everything but the web is ticked.
  const mail = page.getByRole('checkbox', { name: 'Your mail' }); const calendar = page.getByRole('checkbox', { name: 'Your calendar' });
  await expect(mail).toBeChecked(); await expect(calendar).toBeChecked();
  await page.getByLabel('What do you want to reach?').fill(OWED_GOAL.words);
  await page.getByLabel('Which number').selectOption({ label: 'Still owed, from What clients owe by a day' });
  await page.getByLabel('It has to go').selectOption('down');
  await page.getByLabel('This number').fill('0');
  await page.getByLabel('By the end of').fill('2027-01-31');

  // Once the number does, it is what the number and the automations work with and the mail, until the owner ticks.
  await expect(page.getByRole('checkbox', { name: 'Invoice Book' })).toBeChecked(); await expect(mail).toBeChecked(); await expect(calendar).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^HubSpot/u })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /^The web/u })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Add a web search pack first' })).toHaveAttribute('href', '#packs');
  await page.getByLabel('Add an automation').selectOption({ label: 'Remind clients' });
  await page.getByRole('button', { name: 'Add it', exact: true }).click();
  await calendar.focus(); await page.keyboard.press('Space');
  await expect(calendar).toBeChecked(); await expect(calendar).toBeFocused();
  // What that automation finds starts its work only once the owner ticks it, and saying how it helps leaves the tick.
  const starts = page.getByRole('group', { name: 'Work on what these find' }).getByRole('checkbox', { name: 'Remind clients' });
  await expect(starts).not.toBeChecked(); await starts.focus(); await page.keyboard.press('Space'); await expect(starts).toBeChecked();
  await page.getByLabel('How it helps (optional)').fill('It asks for what is late.'); await expect(starts).toBeChecked();
  await expect(page.getByLabel('Its AI')).toHaveValue('');
  await expect(page.locator('[data-goal-model-info]')).toContainText('model-1');
  await page.getByLabel('AI turns a day').fill('1');
  expect(await fits(page)).toBe(true);
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();
  const work = page.locator('.goal-work');
  await expect(work).toContainText('Once you start it, Recued works on it too: up to 1 AI turn a day, then it asks you whether to go on.');
  await expect(work).toContainText('It reads by itself: Your mail, Your calendar, Invoice Book, What its automations find. What “Remind clients” finds starts its work.');
  expect(fx.calls.find((call) => call.method === 'goals.save')!.args.draft).toMatchObject({
    automations: [{ counts: { kind: 'all' }, why: 'It asks for what is late.', wakes: true }],
    work: { uses: { kinds: ['mail', 'calendar'], packs: ['recued-core.invoice-book'] }, quota: { turns: 1, past: 'ask' } } });

  // Its first turn: a result, a task, and more to do. Its turns for the day are used up then.
  fx.state.turn = async (call) => {
    await call(GOAL_KEEP_TOOL, { title: 'Call list for 2 clients', text: `- **Acme**: 3 invoices, says [their email](${EMAIL})\n- Berg: 1 invoice` });
    await call(GOAL_TASK_TOOL, { title: 'Call Acme', note: 'They have not answered.' });
    await call(GOAL_END_TOOL, { next: 'work', then: 'Write to Berg' });
  };
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(work).toContainText('It used its one AI turn for today. It goes on tomorrow morning, or today if you let it.');
  await expect(work).toContainText('AI turns today: 1 of 1.');
  await expect(work.getByRole('link', { name: 'Call Acme' })).toHaveAttribute('href', '#data/task/task%3A1');
  await expect(work.getByRole('link', { name: 'See its turns in Chat' })).toHaveAttribute('href', /^#chat\/session\/goal_/u);
  await expect(page.locator('.goal-trail')).toContainText('It started because you started it. Next: Write to Berg.');

  // What it prepared: read, taken, and still open after the page was painted again.
  await work.getByText('Call list for 2 clients').click();
  await expect(work.locator('.goal-result-text strong')).toHaveText('Acme');
  await expect(work.getByRole('link', { name: 'their email' })).toHaveAttribute('href', EMAIL);
  await work.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(work.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('- **Acme**: 3 invoices, says their email\n- Berg: 1 invoice');
  expect(await fits(page)).toBe(true);

  fx.state.turn = async (call) => { await call(GOAL_END_TOOL, { next: 'wait', then: 'See who has paid', waiting_for: 'Berg to answer', until: '2027-01-07' }); };
  await work.getByRole('button', { name: 'Go on today', exact: true }).click();
  await expect(work).toContainText('It waits for: Berg to answer. Then: See who has paid. It looks again on 7 January, or sooner when something happens.');
  await expect(work).toContainText('AI turns today: 2 of 2.');
  await expect(work.locator('.goal-result-text')).toBeVisible();

  await work.getByRole('button', { name: 'Pause its work', exact: true }).click();
  await expect(work).toContainText('You paused its work.');
  await work.getByRole('button', { name: 'Let it go on', exact: true }).click();
  await expect(work.getByRole('button', { name: 'Pause its work', exact: true })).toBeVisible();

  await work.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(work.getByRole('button', { name: 'Keep it', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(work.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await work.getByRole('button', { name: 'Delete it', exact: true }).click();
  await expect(work.locator('[data-goal-result]')).toHaveCount(0);
  expect(fx.calls.filter((call) => call.method === 'goals.remove_result')).toHaveLength(1);
});

test('what only the owner knows: typed while the page is painted again, told once, and read by its next turn', async ({ page }) => {
  const fx = await setupGoals(page, NOW); const read: Record<string, unknown>[] = [];
  fx.state.turn = async (call) => {
    read.push(await call(GOAL_RECORD_TOOL, {}) as Record<string, unknown>);
    await call(GOAL_END_TOOL, { next: 'wait', then: 'Look for an insurer', waiting_for: 'where the gym is', until: '2027-01-07' });
  };
  const goal = await fx.start({ ...OWED_GOAL, work: { uses: { kinds: [], packs: [] }, quota: { turns: 10, past: 'ask' } } }, goalDay('2027-01-01'));
  const watched = await fx.start(OWED_GOAL, goalDay('2027-01-01'));
  await open(page, `#automation/goals/${goal.goal_id}`);
  const box = page.getByLabel('Tell it something'); const tell = page.getByRole('button', { name: 'Tell it', exact: true });
  await expect(page.locator('.goal-work')).toContainText('It waits for: where the gym is.');
  await tell.click(); await expect(box).toBeFocused(); expect(fx.calls.some((call) => call.method === 'goals.tell')).toBe(false);

  // What is typed stays, with the cursor in it, while the page changes around it.
  await box.pressSequentially('The gym is in Seville,');
  await fx.raise([heldReminder('ask-acme', 'Acme', goalDay('2027-01-03'), goal)]); await expect(page.locator('[data-goal-wait]')).toHaveCount(1);
  await expect(box).toBeFocused(); await page.keyboard.type(' and has no policy yet.');
  const said = 'The gym is in Seville, and has no policy yet.'; await expect(box).toHaveValue(said);
  await page.setViewportSize({ width: 390, height: 844 }); expect(await fits(page)).toBe(true);
  await tell.focus(); await page.keyboard.press('Enter');
  await expect(box).toHaveValue(''); await expect(page.locator('.goal-tell').getByRole('status')).toHaveText('Told. Its next turn reads it.');
  await expect(page.locator('.goal-trail')).toContainText(`You told it: “${said}”`); await expect(page.locator('.goal-trail')).toContainText('It started because you told it something');
  expect(fx.calls.filter((call) => call.method === 'goals.tell').map((call) => call.args)).toEqual([{ goal_id: goal.goal_id, text: said }]);
  expect(read.at(-1)!.the_user_told_you).toMatchObject([{ what: said }]);
  await box.fill('More'); await expect(page.locator('.goal-tell').getByRole('status')).toHaveText('');
  // Leaving with something typed asks first.
  const asked: string[] = []; page.once('dialog', async (dialog) => { asked.push(dialog.message()); await dialog.dismiss(); });
  await page.getByRole('link', { name: 'Back to Overview', exact: true }).click();
  await expect.poll(() => asked).toEqual(['Leave without telling your goal what you wrote?']); await expect(box).toHaveValue('More'); await box.fill('');

  // A goal that only watches has nobody to tell.
  await open(page, `#automation/goals/${watched.goal_id}`);
  await expect(page.locator('.goal-automations')).toBeVisible(); await expect(page.getByLabel('Tell it something')).toHaveCount(0);
});

test('what a goal asks the web: ticked apart, each question on its page, and each answer with the pages it is from', async ({ page }) => {
  const fx = await setupGoals(page, NOW); fx.state.web = true;
  fx.state.packs = [...fx.state.packs, ...Array.from({ length: 8 }, (_, index) => ({ pack: `recued-core.app-${String(index)}`, name: `App ${String(index)}`, kind: 'app' as const }))];
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#automation/goals/new');
  await page.getByLabel('What do you want to reach?').fill(OWED_GOAL.words);
  await page.getByLabel('Which number').selectOption({ label: 'Still owed, from What clients owe by a day' });
  await page.getByLabel('It has to go').selectOption('down');
  await page.getByLabel('This number').fill('0');
  await page.getByLabel('By the end of').fill('2027-01-31');
  // It may be ticked now, and nothing ticks it but the owner.
  const web = page.getByRole('checkbox', { name: /^The web/u });
  await expect(web).toBeEnabled(); await expect(web).not.toBeChecked(); await expect(page.getByRole('link', { name: 'Add a web search pack first' })).toHaveCount(0);
  // The rest is ticked at once, or unticked with the web. What is folded away says how many of it are ticked.
  const reads = page.getByRole('group', { name: 'It reads these by itself' }); const ticked = reads.locator('input:checked'); const folded = reads.locator('[data-goal-packs]');
  await expect(folded.locator('summary')).toHaveText('Your other packs (4)');
  await reads.getByRole('button', { name: 'Tick all but the web', exact: true }).click();
  await expect(ticked).toHaveCount(13); await expect(web).not.toBeChecked(); await expect(folded.locator('summary')).toHaveText('Your other packs (4, 3 ticked)');
  await folded.locator('summary').click(); await folded.getByRole('checkbox', { name: 'App 7' }).uncheck();
  await expect(folded.locator('summary')).toHaveText('Your other packs (4, 2 ticked)');
  await web.check(); await reads.getByRole('button', { name: 'Untick all', exact: true }).click(); await expect(ticked).toHaveCount(0);
  await web.check(); await expect(web).toBeChecked(); await page.getByRole('checkbox', { name: 'Invoice Book' }).check();
  await page.getByRole('button', { name: 'Save and look it over', exact: true }).click();
  const work = page.locator('.goal-work'); await expect(work).toContainText('It reads by itself: The web, Invoice Book.');

  const LATE = 'How soon may a business charge interest on a late invoice in Spain?'; const LAWYER = 'What does a payment order cost in Spain?';
  let asked = false;
  fx.state.turn = async (call, looks_up) => {
    if (looks_up) {
      await call('recued-core/read-web-address', { address: 'https://law.example/late-payment' });
      return 'From the day after it was due.';
    }
    if (!asked) for (const question of [LATE, LAWYER]) await call(GOAL_LOOK_UP_TOOL, { question });
    asked = true; await call(GOAL_END_TOOL, { next: 'wait', then: 'Write to Berg', until: '2027-01-07' });
  };
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(work.locator('[data-goal-result]')).toHaveCount(2);
  await expect(page.locator('.goal-trail')).toContainText(`It asked the web: “${LATE}”`); await expect(page.locator('.goal-trail')).toContainText(`It asked the web: “${LAWYER}”`);
  // The answer names no page, so the page it went to is under it, and opens on its own.
  const answer = work.locator('[data-goal-result]').filter({ hasText: LATE });
  await expect(answer).toContainText('Looked up on the web,'); await answer.getByText(LATE).click();
  await expect(answer.locator('.goal-result-text')).toContainText('From the day after it was due.'); await expect(answer.locator('.goal-result-text')).toContainText('Where it looked:');
  const link = answer.getByRole('link', { name: 'https://law.example/late-payment' });
  await expect(link).toHaveAttribute('href', 'https://law.example/late-payment'); await expect(link).toHaveAttribute('target', '_blank'); await expect(link).toHaveAttribute('rel', /noopener/u);
  expect(await fits(page)).toBe(true);
});

test('what a goal’s own work asks for waits on its page among its automations’ steps, and says whose it is', async ({ page }) => {
  const fx = await setupGoals(page, NOW);
  const goal = await fx.start({ ...OWED_GOAL, work: { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' } } }, goalDay('2027-01-01'));
  await open(page, `#automation/goals/${goal.goal_id}`);
  await expect(page.locator('.goal-work')).toContainText('Recued’s own work');
  await fx.raise([heldReminder('ask-acme', 'Acme', goalDay('2027-01-03'), goal)]);
  await fx.raiseOwn(goal.goal_id, { ...heldReminder('ask-own', 'Berg', goalDay('2027-01-04'), goal), title: 'Send an email to billing@berg.example?', note_prompt: 'optional' });
  const waits = page.locator('[data-goal-wait]');
  await expect(waits).toHaveCount(2);
  await expect(waits.first()).toContainText('“Remind clients”, since 3 January');
  await expect(waits.last()).toContainText('Recued’s own work, since 4 January');
  // Its own work reads what its owner writes beside their answer; an automation's step takes none.
  await expect(waits.first().getByRole('textbox')).toHaveCount(0);
  await waits.last().getByLabel('Add a note (optional)').fill('They paid yesterday. Thank them instead.');
  await waits.last().getByRole('button', { name: /^Deny/u }).click();
  await expect(waits).toHaveCount(1);
  expect(fx.calls.findLast((call) => call.method === 'notification.submitAnswer')!.args).toEqual({ ask_id: 'ask-own', option_id: 'deny', note: 'They paid yesterday. Thank them instead.' });
});

test('a goal that is over asks about each automation its suggestions switched on: one stays on, one is switched off', async ({ page }) => {
  const fx = await setupGoals(page, NOW); fx.state.automations[`dish:${BRIEF}`] = { ...fx.state.automations[`dish:${BRIEF}`]!, on: true };
  const goal = await fx.start({ ...OWED_GOAL, automations: [...OWED_GOAL.automations, { ref: { kind: 'dish', dish_id: BRIEF }, counts: { kind: 'all' } }] }, goalDay('2027-01-01'));
  await fx.over(goal);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `#automation/goals/${goal.goal_id}`);
  const remind = page.locator('[data-goal-automation]').filter({ hasText: 'Remind clients' }); const digest = page.locator('[data-goal-automation]').filter({ hasText: 'Morning digest' });
  await expect(remind).toContainText('It was switched on for this goal, and still runs.');
  await expect(digest.getByRole('button', { name: 'Switch it off', exact: true })).toBeVisible();
  expect(await fits(page)).toBe(true);

  // Its answer takes the question away: the focus goes to the automation it was about.
  await digest.getByRole('button', { name: 'Switch it off', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(digest).toContainText('Off'); await expect(digest.getByRole('button')).toHaveCount(0);
  await expect(digest.getByRole('link', { name: 'Morning digest', exact: true })).toBeFocused();
  await expect(remind.getByRole('button', { name: 'Keep it on', exact: true })).toBeVisible();
  await remind.getByRole('button', { name: 'Keep it on', exact: true }).click();
  await expect(remind.getByRole('button')).toHaveCount(0); await expect(remind.locator('.goal-state')).toHaveCount(0);
  await expect(page.locator('.goal-trail')).toContainText('You switched off “Morning digest”.'); await expect(page.locator('.goal-trail')).toContainText('You kept “Remind clients” on.');
  expect(fx.calls.filter((call) => call.method === 'goals.keep_automation').map((call) => call.args)).toEqual([
    { goal_id: goal.goal_id, automation: `dish:${BRIEF}`, keep: false }, { goal_id: goal.goal_id, automation: `dish:${REMIND}`, keep: true }]);
});

test('a server from before goals shows Automation as it was', async ({ page }) => {
  await open(page, '#automation');
  await expect(page.locator('.automation-overview-toolbar')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Goals', exact: true })).toHaveCount(0);
  await expect(page.locator('.goals')).toBeHidden();
});
