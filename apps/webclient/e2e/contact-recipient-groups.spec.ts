import { expect, test, type Page } from '@playwright/test';
import type { ContactRecipientGroup, ContactRecipientGroupSave, ContactRecipientGroupMemberReview } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 420 } });

const desk = 'alex+desk@example.test';
const savedName = 'Team update';
const launch = (page: Page) => page.getByRole('button', { name: 'Recipient groups', exact: true });
const more = (page: Page) => page.getByRole('button', { name: 'More', exact: true });
const groups = (page: Page) => page.locator('dialog.contact-recipient-groups[open]');
const compose = (page: Page) => page.getByRole('dialog', { name: 'New mail', exact: true });
const recipients = (page: Page) => compose(page).locator('[data-form-array-item="to"]');
const draftMail = (page: Page) => groups(page).getByRole('button', { name: 'Draft email', exact: true });

const boot = async (page: Page, seedGroup = false): Promise<void> => {
  await page.addInitScript(({ desk, savedName, seedGroup }) => {
    const alex = { contact_id: 'contact-alex', email: 'alex@example.test', name: 'Alex Rivera', source: 'manual',
      first_seen: 1_700_000_000_000, last_interaction: 1_700_000_000_000, interaction_count: 4 };
    const blair = { ...alex, contact_id: 'contact-blair', email: 'blair@example.test', name: 'Blair Chen' };
    const contacts = [alex, blair];
    const storageKey = 'contact-recipient-group-fixture';
    const linked = () => sessionStorage.getItem('recipient-group-alias-removed') === null;
    const group = (): ContactRecipientGroup | null => JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (seedGroup && !group()) sessionStorage.setItem(storageKey, JSON.stringify({
      id: '00000000000000000000000000000001', name: savedName, revision: 1,
      members: [{ contact_id: alex.contact_id, name: alex.name, email: desk, status: 'ready' }],
    }));
    Object.assign(window, { __connectionsFixture: async (method: string, raw: unknown) => {
      const args = raw as Record<string, unknown>;
      if (method === 'contact.list') return { result: { contacts, total: contacts.length } };
      if (method === 'contact.search.local') {
        const query = (args.query as string).toLowerCase();
        const matches = contacts.filter(contact => [contact.name, contact.email,
          ...(contact === alex && linked() ? [desk] : [])].some(value => value.toLowerCase().includes(query)));
        return { result: { contacts: matches, total: matches.length } };
      }
      if (method === 'contact.get') {
        const contact = contacts.find(contact => contact.contact_id === args.email || contact.email === args.email);
        return { result: { contact: contact ?? null,
          identifiers: { emails: contact === alex && linked() ? [desk] : [], phones: [] } } };
      }
      if (method === 'contact.recipient_groups.list') {
        const saved = group();
        return { result: { groups: saved ? [{ id: saved.id, name: saved.name, member_count: saved.members.length }] : [] } };
      }
      if (method === 'contact.recipient_groups.get') {
        const saved = group();
        if (!saved || saved.id !== args.id) return { error: { code: 'not_found', message: 'Group not found.' } };
        return { result: { ...saved, members: saved.members.map(member => ({ ...member,
          status: member.email === desk && !linked() ? 'address_unlinked' : 'ready',
        })) } };
      }
      if (method === 'contact.recipient_groups.save') {
        const save = raw as ContactRecipientGroupSave;
        const members: ContactRecipientGroupMemberReview[] = save.members.map(member => ({ ...member, status: 'ready',
          name: contacts.find(contact => contact.contact_id === member.contact_id)?.name }));
        const saved = { id: save.id, name: save.name, revision: save.expected_revision + 1, members };
        sessionStorage.setItem(storageKey, JSON.stringify(saved));
        return { result: saved };
      }
      if (method === 'contact.recipient_groups.delete') {
        sessionStorage.removeItem(storageKey);
        return { result: { deleted: true } };
      }
      if (method === 'collection.mail.list') return { result: { instances: [{ slug: 'work', adapter_type: 'gmail',
        account_email: 'owner@example.test', send_capable: true, draft_capable: true, receive_capable: true,
        auth_state: 'healthy', caps: {} }] } };
      if (method === 'execute') sessionStorage.setItem('recipient-group-executed-recipe', String(args.recipe_id));
      return undefined;
    } });
  }, { desk, savedName, seedGroup });
  await page.goto(`${HARNESS_URL}?data=contacts&settle_reads=1&connection=source-answer#data/contact`);
  await expect(more(page)).toBeVisible();
  await expect(launch(page)).toBeHidden();
};

const showGroups = async (page: Page): Promise<void> => {
  if (await more(page).getAttribute('aria-expanded') === 'false') await more(page).click();
  await launch(page).click();
};

const showSavedGroup = async (page: Page): Promise<void> => {
  await showGroups(page);
  await groups(page).getByRole('button', { name: savedName, exact: true }).click();
  await expect(groups(page).getByRole('heading', { name: savedName, exact: true })).toBeVisible();
};

const addMember = async (page: Page, query: string, name: string, address: string): Promise<void> => {
  const editor = groups(page);
  await editor.getByRole('searchbox', { name: 'Find contacts' }).fill(query);
  await editor.getByRole('button', { name, exact: true }).click();
  await editor.getByRole('combobox', { name: `Email address for ${name}`, exact: true }).selectOption(address);
  await editor.getByRole('button', { name: 'Add to group', exact: true }).click();
};

test('saves alternate addresses and opens an editable draft from a reopened recipient group', async ({ page }) => {
  await boot(page);
  await showGroups(page);
  const modal = groups(page);
  await modal.getByRole('button', { name: 'New group', exact: true }).click();
  await modal.getByRole('textbox', { name: 'Group name' }).fill(savedName);
  await addMember(page, desk, 'Alex Rivera', desk);
  await addMember(page, 'Blair', 'Blair Chen', 'blair@example.test');
  await expect(modal.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
  const save = modal.getByRole('button', { name: 'Save group', exact: true });
  await expect(save).toBeInViewport();
  await save.click();
  await expect(modal.getByRole('heading', { name: savedName, exact: true })).toBeVisible();
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await showSavedGroup(page);
  await draftMail(page).click();
  await expect(modal).toHaveCount(0);
  await expect(recipients(page)).toHaveCount(2);
  await expect(recipients(page).nth(0)).toHaveValue(desk);
  await expect(recipients(page).nth(1)).toHaveValue('blair@example.test');
  await recipients(page).nth(0).fill('one-off@example.test');
  await expect(recipients(page).nth(0)).toHaveValue('one-off@example.test');
  await compose(page).getByRole('button', { name: 'Close', exact: true }).click();
  await compose(page).getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(launch(page)).toBeFocused();
  expect(await page.evaluate(() => sessionStorage.getItem('recipient-group-executed-recipe'))).toBeNull();

  await showSavedGroup(page);
  await expect(modal.getByRole('list', { name: 'Group members' })).toContainText(desk);
  await modal.getByRole('button', { name: 'Delete group…', exact: true }).click();
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(draftMail(page)).toBeEnabled();
  await modal.getByRole('button', { name: 'Delete group…', exact: true }).click();
  await modal.getByRole('button', { name: 'Delete group', exact: true }).click();
  await expect(modal.getByText('No recipient groups yet.', { exact: true })).toBeVisible();
});

test('checks a saved address again at draft time and requires an explicit replacement', async ({ page }) => {
  await boot(page, true);
  await showSavedGroup(page);
  await page.evaluate(() => sessionStorage.setItem('recipient-group-alias-removed', '1'));
  await draftMail(page).click();
  await expect(groups(page).getByText('This address is no longer linked to this contact.')).toBeVisible();
  await expect(draftMail(page)).toBeDisabled();
  await expect(compose(page)).toHaveCount(0);

  const modal = groups(page);
  await modal.getByRole('button', { name: 'Edit group', exact: true }).click();
  const save = modal.getByRole('button', { name: 'Save group', exact: true });
  await expect(save).toBeDisabled();
  await modal.getByRole('button', { name: 'Change address for Alex Rivera', exact: true }).click();
  const address = modal.getByRole('combobox', { name: 'Email address for Alex Rivera', exact: true });
  await expect(address).toBeFocused();
  await expect(address).toHaveValue('');
  await address.selectOption('alex@example.test');
  await modal.getByRole('button', { name: 'Use this address', exact: true }).click();
  await save.click();
  await draftMail(page).click();
  await expect(recipients(page)).toHaveCount(1);
  await expect(recipients(page)).toHaveValue('alex@example.test');
});
