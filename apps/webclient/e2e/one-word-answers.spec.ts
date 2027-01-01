/** D-444 §10 — "Get a one-word answer by email" in the browser: once through the form on a phone, and once on a desktop from
 *  a flow, past a failed step and on to the template it made. What the form refuses and what it makes are unit tests
 *  (`src/automation/__tests__/one-word-answers.test.ts`). */
import { expect, test, type Page } from '@playwright/test';
import type { Dish } from '@recued/contracts';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const dish = (recipe_id: string, name: string): Dish => ({
  dish_id: `dsh_${recipe_id}`, recipe_id, publisher_id: 'local', name, is_default: true, config_overlay: {}, enabled: true, created_at: FIXED_NOW,
});

/** A server that keeps what it is told. `fail`: the next call of that name does nothing and fails. */
const setup = async (page: Page) => {
  const types: Record<string, unknown>[] = [];
  const templates: Record<string, unknown>[] = [];
  const triggers: Record<string, unknown>[] = [];
  const dishes = [dish('ask', 'Ask for the purchase'), dish('order', 'Order the goods')];
  const faults: { fail?: string } = {};
  await page.exposeFunction('__oneWord', (method: string, args: Record<string, any>) => {
    if (method === faults.fail) { delete faults.fail; return { error: { code: 'internal', message: 'The disk is full' } }; }
    const gone = (rows: Record<string, unknown>[], key: string, id: unknown) => {
      rows.splice(0, rows.length, ...rows.filter((row) => row[key] !== id));
      return { result: { deleted: true } };
    };
    switch (method) {
      case 'mail_fact.type.list': return { result: { types } };
      case 'mail_fact.template.list': return { result: { templates } };
      case 'mail_fact.template.get': return { result: { template: templates.find((row) => row.template_id === args.template_id) ?? null } };
      case 'dishes.list': return { result: { dishes, last_runs: {}, automation_limits: { email_steps: true, one_word_answers: true } } };
      case 'collection.mail.list': return { result: { instances: [{ slug: 'work', account_email: 'sam@company.example' }] } };
      case 'triggers.list': return { result: { triggers } };
      case 'mail_fact.type.create': types.push(args.spec); return { result: { type: args.spec } };
      case 'mail_fact.template.create': {
        const row = { ...args.definition, active: args.active, template_id: 'mtpl_new', origin: { kind: 'owner' }, revision: 1, created_at: FIXED_NOW, updated_at: FIXED_NOW,
          health: { matched: 0, entered: 0, not_entered: 0 } };
        templates.push(row);
        return { result: { template: row } };
      }
      case 'mail_fact.template.update': Object.assign(templates[0]!, { active: args.active }); return { result: { template: templates[0] } };
      case 'recipe.save': return { result: { saved: true, recipe_id: args.recipe.recipe_id, name: args.recipe.metadata.name } };
      case 'dishes.create': { const made = { ...dish(args.recipe_id, args.name), ...args }; dishes.push(made); return { result: { dish: made } }; }
      case 'triggers.create': {
        const row = { ...args, trigger_id: `evt_${triggers.length}`, pattern: `data.${args.on}.thing.*`, origin: 'user', created_at: FIXED_NOW, last_fired_at: null, last_error: null };
        triggers.push(row);
        return { result: { trigger: row } };
      }
      case 'mail_fact.template.delete': return gone(templates, 'template_id', args.template_id);
      case 'mail_fact.type.delete': return gone(types, 'id', args.type_id);
      case 'triggers.delete': return gone(triggers, 'trigger_id', args.trigger_id);
      case 'dishes.delete': dishes.splice(0, dishes.length, ...dishes.filter((row) => row.dish_id !== args.dish_id)); return { result: { deleted: true } };
      case 'recipe.delete': return { result: { deleted: true } };
      default: return undefined;
    }
  });
  await page.addInitScript(() => {
    const callback = (window as unknown as { __oneWord: NonNullable<Window['__connectionsFixture']> }).__oneWord;
    window.__connectionsFixture = (method, args) => callback(method, args);
  });
  return { types, templates, triggers, dishes, faults };
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('on a phone: from the menu to a sentence to send, with every answer chosen by the owner', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const made = await setup(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  await page.getByText('Add automation', { exact: true }).first().click();
  await page.getByRole('link', { name: 'Get a one-word answer by email' }).click();
  const setUp = page.getByRole('button', { name: 'Set it up' });
  await setUp.click();
  // What is missing stands at its field, and the cursor is there.
  await expect(page.getByRole('alert')).toContainText('Enter one address');
  await expect(page.getByLabel('Who answers?')).toBeFocused();
  await page.keyboard.type('ana@company.example');
  await page.getByLabel('Words in the subject').fill('Purchase request');
  await page.getByLabel('Starts').nth(0).selectOption({ label: 'Order the goods' });
  await setUp.click();
  await expect(page.getByRole('alert')).toContainText('Choose what “Rejected” starts.');
  await expect(page.getByLabel('Starts').nth(1)).toBeFocused();
  await page.getByLabel('Starts').nth(1).selectOption({ label: 'Notify me in Recued' });
  await page.getByRole('textbox', { name: 'Answer 2' }).fill('Declined, No');
  await expect(page.locator('#ow-sentence')).toHaveText('Please reply with one word: Approved or Declined.');
  expect(await fits(page)).toBe(true);
  await setUp.click();
  await expect(page.locator('#ow-done')).toBeFocused();
  await expect(page.locator('#ow-done')).toContainText('the answers of ana@company.example');
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Please reply with one word: Approved or Declined.');
  expect(await fits(page)).toBe(true);
  expect(made.templates).toMatchObject([{ active: true, ask_owner: 'answer' }]);
  expect(made.triggers.map((row) => row.where)).toEqual([{ answer: 'approved' }, { answer: 'declined' }]);
});

test('on a desktop: from a flow, a failed step leaves nothing and loses nothing typed, and the template can be changed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const made = await setup(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/new/answers/dsh_ask`);
  await expect(page.getByText('shown in the flow of “Ask for the purchase”')).toBeVisible();
  // The one that asked is no answer's start.
  await expect(page.getByLabel('Starts').first().locator('option')).toHaveText(['Choose', 'Nothing', 'Notify me in Recued', 'Order the goods']);
  await page.getByLabel('Anyone I send it to').check();
  await expect(page.getByLabel('Who answers?')).toBeDisabled();
  await page.getByLabel('Words in the subject').fill('Quote');
  await page.getByRole('button', { name: 'Add an answer' }).click();
  await expect(page.getByRole('textbox', { name: 'Answer 3' })).toBeFocused();
  await page.keyboard.type('Later');
  await page.getByRole('button', { name: 'Remove answer 2' }).click();
  await page.getByLabel('Starts').nth(0).selectOption({ label: 'Order the goods' });
  await page.getByLabel('Starts').nth(1).selectOption({ label: 'Nothing' });
  made.faults.fail = 'triggers.create';
  await page.getByRole('button', { name: 'Set it up' }).click();
  await expect(page.getByRole('alert')).toContainText('Nothing was set up. The disk is full');
  expect([made.types, made.templates, made.triggers]).toEqual([[], [], []]);
  await expect(page.getByLabel('Words in the subject')).toHaveValue('Quote');
  await page.getByRole('button', { name: 'Set it up' }).click();
  await expect(page.locator('#ow-done')).toContainText('everyone you send it to');
  expect(made.triggers).toMatchObject([{ dish_id: 'dsh_order', after_dish_id: 'dsh_ask', where: { answer: 'approved' } }]);
  await page.getByRole('link', { name: 'Change the words' }).click();
  await expect(page.locator('[data-one-word-sentence]')).toHaveText('Please reply with one word: Approved or Later.');
  await page.getByLabel('Later', { exact: true }).fill('Another time');
  await expect(page.locator('[data-one-word-sentence]')).toHaveText('Please reply with only one of these: Approved or Another time.');
  await expect(page.getByLabel('If an email does not say, ask me for')).toHaveValue('answer');
});
