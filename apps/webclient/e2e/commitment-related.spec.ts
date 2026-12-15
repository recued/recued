import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installCommitmentRelatedFixture } from './helpers/commitment-related-fixture.js';

installFullAppHooks();
test.use({ timezoneId: 'America/Los_Angeles' });
type Fixture = Awaited<ReturnType<typeof installCommitmentRelatedFixture>>;
const reader = (page: Page) => page.locator('.work-entity-commitment-reader');
const panel = (page: Page) => reader(page).locator('[data-commitment-section="related"]');
const row = (page: Page, key: string) => panel(page).locator('[data-commitment-related-row]').filter({ has: page.locator(`[data-commitment-related-key="${key}"]`) });
const button = (page: Page, key: string, action: 'open' | 'preview' = 'open') => row(page, key).locator(`[data-action="${action}-commitment-related"]`);
const boot = async (page: Page, prepare?: (f: Fixture) => void, hash = '#data/commitment/promise-one') => {
  const f = await installCommitmentRelatedFixture(page); prepare?.(f);
  await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple&settle_reads=1${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  if (hash.startsWith('#data/commitment/')) await expect(reader(page)).toHaveAttribute('data-commitment-id', 'promise-one'); return f;
};
const expand = async (page: Page) => { await panel(page).locator('summary').click(); await expect(panel(page)).toHaveAttribute('open', ''); };
const preview = async (page: Page, key: string, kind: 'Contact' | 'Project' | 'Task') => {
  await button(page, key, 'preview').click(); const region = row(page, key).getByRole('region', { name: `${kind} preview`, exact: true });
  await expect(region.locator('dl')).toBeVisible(); return region;
};

test('desktop Edit Commitment saves a new contact and cleared deadline and keeps the original evidence and links', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const f = await boot(page, undefined, '#data/commitment');
  try {
    const newContact = await f.seedContact('morgan@example.test', 'Morgan Lee');
    const selected = page.locator('button[data-entity-id="promise-one"]');
    await selected.click();
    const record = reader(page);
    const edit = record.getByRole('button', { name: 'Edit', exact: true });
    const evidence = record.locator('[data-commitment-section="evidence"]');
    await evidence.locator('summary').click();
    const editor = page.getByRole('dialog', { name: 'Edit Commitment', exact: true });
    const statement = editor.getByRole('textbox', { name: 'Statement', exact: true });
    const contact = editor.getByRole('combobox', { name: 'Counterparty contact', exact: true });
    const deadline = editor.getByLabel('Promised for at', { exact: true });
    const save = editor.getByRole('button', { name: 'Save', exact: true });
    const cancel = editor.getByRole('button', { name: 'Cancel', exact: true });
    await edit.press('Enter');
    const status = editor.getByRole('region', { name: 'Commitment status', exact: true });
    for (const control of [
      status.getByRole('button', { name: 'Mark fulfilled', exact: true }),
      status.getByRole('button', { name: 'Cancel commitment', exact: true }),
      statement, contact, deadline, save, cancel,
    ]) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }

    await statement.fill('Unfinished promise edit');
    await cancel.press('Enter');
    const discard = page.getByRole('alertdialog', { name: 'Discard your commitment changes?', exact: true });
    await discard.getByRole('button', { name: 'Discard changes', exact: true }).press('Enter');
    await expect(editor).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(evidence).toHaveAttribute('open', '');
    expect(f.saved()).toEqual(f.original);
    expect(f.writes).toEqual([]);

    await edit.press('Enter');
    await deadline.fill('');
    await contact.fill('Morgan');
    await editor.getByRole('option').filter({ hasText: newContact.email }).click();
    await expect(contact).toHaveValue('Morgan Lee');
    await save.press('Enter');
    await expect(record).toContainText('Commitment saved.');
    await expect(record).toHaveAttribute('data-commitment-id', f.original.id);
    await expect(record.locator('.work-entity-commitment-meta')).toContainText('Morgan Lee');
    await expect(record.locator('.work-entity-commitment-meta')).toContainText('No deadline');
    await expect(evidence).toHaveAttribute('open', '');
    await expect(evidence).toContainText('I will send the revised proposal.');
    await expect(selected).toHaveAttribute('aria-current', 'true');
    expect(f.writes).toEqual([{ method: 'work_entity.upsert', args: expect.objectContaining({
      kind: 'commitment', id: f.original.id, counterparty_contact_id: newContact.contact_id,
    }) }]);
    expect(f.saved()).toMatchObject({
      counterparty_contact_id: newContact.contact_id,
      blocks_project_ids: f.original.blocks_project_ids,
      blocks_task_ids: f.original.blocks_task_ids,
      evidence_blob: f.original.evidence_blob,
    });
    expect(f.saved()?.promised_for_at).toBeUndefined();
  } finally { f.dispose(); }
});

test('the short desktop commitment reader shows evidence and related work and restores focus after a related visit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const statement = 'Send the revised proposal with the final launch schedule and signed pricing addendum';
  const f = await boot(page, fixture => {
    fixture.patch({ statement, due_status: 'overdue', promised_for_at: Date.parse('2026-11-19T23:00:00Z'),
      monetary_value: { amount: '2875.00', currency: 'USD' } });
    fixture.seedProjects(18);
  }, '#data/commitment');
  try {
    const selected = page.locator('button[data-entity-id="promise-one"]');
    const other = page.locator('button[data-entity-id="promise-two"]');
    const source = page.getByRole('combobox', { name: 'Source', exact: true });
    const direction = page.getByRole('combobox', { name: 'Who owes', exact: true });
    const status = page.getByRole('combobox', { name: 'Commitment status', exact: true });
    const search = page.getByRole('searchbox', { name: 'Search commitments', exact: true });
    const filters = page.getByRole('button', { name: 'Commitment filters', exact: true });
    await expect(other).toBeVisible();
    await filters.click();
    await source.selectOption('recued.commitment');
    await direction.selectOption('outbound');
    await status.selectOption('open');
    await search.fill('revised proposal');
    await expect(other).toHaveCount(0);
    const searchBeforeRead = (await search.boundingBox())!;
    await selected.click();
    const pane = page.getByRole('region', { name: statement, exact: true });
    await expect(pane).toBeVisible();
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(filters).toHaveAttribute('aria-expanded', 'false');
    expect((await search.boundingBox())!.width).toBeCloseTo(searchBeforeRead.width, 0);
    const listBox = (await selected.boundingBox())!;
    expect(listBox.x + listBox.width).toBeLessThan((await pane.boundingBox())!.x);
    await expect(pane.locator('.work-entity-commitment-meta')).toContainText('Riley <team>');
    const evidence = pane.locator('[data-commitment-section="evidence"]');
    for (const item of [pane.getByRole('heading', { name: statement, exact: true }),
      pane.getByText('Overdue', { exact: true }), pane.getByText('Deadline', { exact: true }),
      pane.getByRole('button', { name: 'Draft follow-up', exact: true }),
      pane.getByRole('button', { name: 'Mark fulfilled', exact: true }),
      evidence.locator('summary'), panel(page).locator('summary')]) {
      await expect(item).toBeInViewport({ ratio: 1 });
    }
    await evidence.locator('summary').click();
    await expand(page);
    const key = 'project:paged-14';
    await preview(page, key, 'Project');
    const open = button(page, key);
    await open.scrollIntoViewIfNeeded(); await open.focus();
    const content = pane.locator('.work-entity-commitment-content');
    const top = await content.evaluate(el => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await expect(pane.getByRole('button', { name: 'Mark fulfilled', exact: true })).toBeInViewport();
    await open.press('Enter');
    await expect(page.locator('[data-project-overview="paged-14"]')).toBeVisible();
    await page.getByRole('button', { name: 'Back to commitment', exact: true }).click();
    await expect(pane).toBeVisible();
    await expect(open).toBeFocused();
    await expect(evidence).toHaveAttribute('open', '');
    await expect(row(page, key).getByRole('region')).toBeVisible();
    await expect(search).toHaveValue('revised proposal');
    await expect(filters).toHaveAccessibleDescription(/I owe.*Open.*Recued/);
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect.poll(async () => Math.abs(await content.evaluate(el => el.scrollTop) - top)).toBeLessThan(3);
    await pane.getByRole('button', { name: 'Close', exact: true }).press('Enter');
    await expect(selected).toBeFocused();
    await expect(source).toHaveValue('recued.commitment');
    await expect(direction).toHaveValue('outbound');
    await expect(status).toHaveValue('open');
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('the desktop commitment list lets a newer selection supersede a delayed read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const f = await boot(page, undefined, '#data/commitment');
  try {
    const first = page.locator('button[data-entity-id="promise-one"]');
    const selected = page.locator('button[data-entity-id="promise-two"]');
    f.hold('work_entity.get', 'promise-one');
    await first.click(); await expect.poll(f.pending).toBe(true);
    await selected.click();
    const pane = page.getByRole('region', { name: 'Another promise', exact: true });
    await expect(pane).toBeVisible();
    f.release();
    await page.waitForFunction(() => (window as unknown as { __commitmentRelatedSettled: Record<string, number> }).__commitmentRelatedSettled['work_entity.get:promise-one'] > 0);
    await expect(pane).toBeVisible();
    await expect(selected).toHaveAttribute('aria-current', 'true');
    f.fail('work_entity.get', 'promise-one');
    await first.click();
    await expect(page.getByRole('alert')).toContainText('This read was interrupted.');
    await expect(pane.getByRole('button', { name: 'Draft follow-up', exact: true })).toBeEnabled();
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await page.goBack();
    await expect(pane).toHaveCount(0);
    await expect(selected).toBeFocused();
  } finally { f.dispose(); }
});

test('loads linked names lazily and previews saved contact, task and project details without changing the promise', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 }); const f = await boot(page);
  try {
    expect(f.reads.filter(read => read.method === 'work_entity.get' && (read.kind === 'task' || read.kind === 'project'))).toEqual([]);
    await expand(page); const contact = await preview(page, `contact:${f.person.contact_id}`, 'Contact');
    await expect(contact).toContainText('riley@example.test'); await expect(contact).toContainText('Example Co');
    await expect(contact.locator('img,script')).toHaveCount(0);
    await contact.getByRole('button', { name: 'Close preview', exact: true }).press('Escape'); await expect(contact).toHaveCount(0);
    await expect(button(page, `contact:${f.person.contact_id}`, 'preview')).toBeFocused(); await expect(reader(page)).toBeVisible();
    const project = await preview(page, 'project:project-one', 'Project'); await expect(project).toContainText('Keep the original launch scope.');
    const task = await preview(page, 'task:task-one', 'Task'); await expect(task).toContainText('Saved statusOpen'); await expect(task).toContainText('Keep these task notes.');
    await expect(row(page, 'task:task-two')).toContainText('Saved status: Completed');
    await page.screenshot({ path: info.outputPath('commitment-related-phone.png'), fullPage: true });
    expect(f.saved()).toEqual(f.original); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const kind of ['contact', 'project', 'task'] as const) {
  test(`opens a linked ${kind} and returns to the same commitment, preview, scroll position and control`, async ({ page }) => {
    const f = await boot(page);
    try {
      const key = kind === 'contact' ? `contact:${f.person.contact_id}` : `${kind}:${kind}-one`;
      await reader(page).locator('[data-commitment-section="evidence"] summary').click(); await expand(page);
      await preview(page, key, kind === 'contact' ? 'Contact' : kind === 'project' ? 'Project' : 'Task');
      const open = button(page, key); await open.focus();
      const hash = await page.evaluate(() => location.hash), top = await reader(page).locator('.work-entity-commitment-content').evaluate(el => el.scrollTop);
      await open.press('Enter'); await expect(reader(page)).toHaveCount(0);
      if (kind === 'contact') await expect(page.locator('[data-recued-data-contact-detail]')).toContainText('Riley <team>');
      else if (kind === 'project') await expect(page.locator('[data-project-overview="project-one"]')).toBeVisible();
      else await expect(page.locator('.work-entity-task-reader')).toContainText('Review the proposal');
      if (kind === 'task') await page.goBack(); else await page.getByRole('button', { name: /Back to commitment/ }).click();
      await expect(reader(page)).toHaveAttribute('data-commitment-id', 'promise-one'); await expect(open).toBeFocused();
      expect(await page.evaluate(() => location.hash)).toBe(hash); await expect(panel(page)).toHaveAttribute('open', '');
      await expect(reader(page).locator('[data-commitment-section="evidence"]')).toHaveAttribute('open', '');
      await expect(row(page, key).getByRole('region')).toBeVisible();
      expect(Math.abs((await reader(page).locator('.work-entity-commitment-content').evaluate(el => el.scrollTop)) - top)).toBeLessThan(3);
      expect(f.saved()).toEqual(f.original); expect(f.writes).toEqual([]);
    } finally { f.dispose(); }
  });
}

test('refreshes a task title changed during a child visit without rewriting the commitment links', async ({ page }) => {
  const f = await boot(page);
  try {
    await expand(page); await button(page, 'task:task-one').click(); await expect(page.locator('.work-entity-task-reader')).toBeVisible();
    f.renameTask('A title changed elsewhere'); await page.getByRole('button', { name: 'Back to commitment', exact: true }).click();
    await expect(button(page, 'task:task-one')).toHaveAccessibleName('Open task A title changed elsewhere');
    await expect(button(page, 'task:task-one')).toBeFocused(); expect(f.saved()).toEqual(f.original); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('reports missing links, retries them, and refuses a project replaced after its label was read', async ({ page }) => {
  const f = await boot(page, f => f.deleteTask());
  try {
    await expand(page); await expect(row(page, 'task:task-one')).toContainText('no longer available');
    f.restoreTask(); await row(page, 'task:task-one').getByRole('button', { name: /Try/ }).click();
    await expect(button(page, 'task:task-one')).toHaveAccessibleName('Open task Recovered task');
    await expect(button(page, 'project:project-one')).toBeEnabled(); f.replaceProject(); await button(page, 'project:project-one').click();
    await expect(row(page, 'project:project-one')).toContainText('Could not load this project');
    await expect(reader(page)).toBeVisible(); await expect(page.locator('[data-project-overview]')).toHaveCount(0); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const action of ['preview', 'open'] as const) {
  test(`retires a delayed ${action} when another commitment opens`, async ({ page }) => {
    const f = await boot(page);
    try {
      await expand(page); await expect(button(page, 'project:project-one')).toBeEnabled(); f.hold('work_entity.get', 'project-one');
      await button(page, 'project:project-one', action).click(); await expect.poll(f.pending).toBe(true);
      await page.evaluate(() => window.__app.setHash('#data/commitment/promise-two')); await expect(reader(page)).toHaveAttribute('data-commitment-id', 'promise-two');
      f.release(); await expect(panel(page)).not.toHaveAttribute('open', '');
      await expect(page.locator('[data-project-overview]')).toHaveCount(0); expect(f.writes).toEqual([]);
    } finally { f.dispose(); }
  });
}

test('keeps an existing mail draft and its commitment in place when a linked-record navigation is declined', async ({ page }) => {
  const f = await boot(page);
  try {
    await expand(page); await expect(button(page, 'project:project-one')).toBeEnabled();
    await reader(page).getByRole('button', { name: 'Draft follow-up', exact: true }).click();
    const mail = page.getByRole('dialog', { name: 'New mail', exact: true });
    const body = mail.locator('[data-form-field="body"]');
    await body.fill('Keep this unfinished draft.');
    await expect(body).toBeFocused();
    const projectReads = f.reads.filter(read => read.method === 'work_entity.get' && read.id === 'project-one').length;
    const hash = await page.evaluate(() => location.hash);
    await button(page, 'project:project-one').evaluate(node => (node as HTMLButtonElement).click());
    await expect(body).toBeFocused();
    await expect(body).toHaveValue('Keep this unfinished draft.');
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    expect(f.reads.filter(read => read.method === 'work_entity.get' && read.id === 'project-one')).toHaveLength(projectReads);
    await expect(reader(page)).toHaveAttribute('data-commitment-id', 'promise-one'); await expect(page.locator('[data-project-overview]')).toHaveCount(0);
    await mail.getByRole('button', { name: 'Close', exact: true }).click(); await mail.getByRole('button', { name: 'Discard draft', exact: true }).click();
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('loads a bounded page of links and offers the rest explicitly', async ({ page }) => {
  const f = await boot(page, f => f.seedProjects(25));
  try {
    await expand(page); await expect(panel(page).locator('[data-commitment-related-row]')).toHaveCount(20);
    await expect(button(page, 'project:paged-18')).toBeEnabled();
    expect(f.reads.filter(read => read.method === 'work_entity.get' && read.kind === 'project')).toHaveLength(19);
    await panel(page).getByRole('button', { name: 'More related records', exact: true }).click();
    await expect(panel(page).locator('[data-commitment-related-row]')).toHaveCount(28); await expect(button(page, 'project:paged-24')).toBeEnabled();
    await expect(button(page, 'task:task-one')).toBeEnabled(); await expect(row(page, 'project:paged-19').getByRole('heading')).toBeFocused(); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

for (const kind of ['contact', 'project'] as const) {
  test(`browser Back protects an unsaved ${kind} edit before returning to the commitment`, async ({ page }) => {
    const f = await boot(page);
    try {
      await expand(page); await button(page, kind === 'contact' ? `contact:${f.person.contact_id}` : 'project:project-one').click();
      if (kind === 'contact') await page.locator('[data-recued-data-contact-detail]').getByRole('button', { name: 'Edit', exact: true }).click();
      else await page.locator('[data-project-overview]').getByRole('button', { name: 'Edit project', exact: true }).click();
      const input = kind === 'contact' ? page.getByRole('dialog', { name: 'Edit contact', exact: true }).getByLabel('Name', { exact: true })
        : page.locator('.work-entity-dialog[data-kind="project"] [data-form-field="title"]');
      await input.fill('Unfinished child edit');
      const hash = await page.evaluate(() => location.hash), prompts: string[] = [];
      page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.dismiss(); }); await page.goBack();
      await expect.poll(() => prompts.length).toBe(1); expect(await page.evaluate(() => location.hash)).toBe(hash); await expect(input).toHaveValue('Unfinished child edit');
      page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.accept(); }); await page.goBack();
      await expect.poll(() => prompts.length).toBe(2); await expect(reader(page)).toHaveAttribute('data-commitment-id', 'promise-one');
      await expect(button(page, kind === 'contact' ? `contact:${f.person.contact_id}` : 'project:project-one')).toBeFocused();
      expect(f.saved()).toEqual(f.original); expect(f.writes).toEqual([]);
    } finally { f.dispose(); }
  });
}

test('preserves a project entry point through a visit to another project from its commitment', async ({ page }) => {
  const f = await boot(page, f => { f.seedProject('project-other'); f.patch({ blocks_project_ids: ['project-one', 'project-other'] }); }, '#data/project/project-one');
  try {
    const original = page.locator('[data-project-overview="project-one"]'); await original.locator('[data-project-item-id="promise-one"]').click();
    await expand(page); await button(page, 'project:project-other').click();
    await page.locator('[data-project-overview="project-other"]').getByRole('button', { name: 'Back to commitment', exact: true }).click();
    await expect(button(page, 'project:project-other')).toBeFocused(); await reader(page).getByRole('button', { name: 'Back to project', exact: true }).click();
    await expect(original).toBeVisible(); await expect(original.locator('[data-project-item-id="promise-one"]')).toBeFocused(); expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('leaves a new focus choice alone while a delayed return refresh completes', async ({ page }) => {
  const f = await boot(page);
  try {
    await expand(page); await button(page, 'task:task-one').click(); await expect(page.locator('.work-entity-task-reader')).toBeVisible();
    f.hold('work_entity.get', 'promise-one'); await page.getByRole('button', { name: 'Back to commitment', exact: true }).click();
    await expect.poll(f.pending).toBe(true); const chosen = reader(page).locator('[data-commitment-section="evidence"] summary'); await chosen.click();
    f.release(); await expect(button(page, 'task:task-one')).toBeEnabled(); await expect(chosen).toBeFocused(); await expect(chosen.locator('..')).toHaveAttribute('open', '');
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

test('does not replace the original promise with a reused ID when returning from a linked record', async ({ page }) => {
  const f = await boot(page);
  try {
    await expand(page); await button(page, 'project:project-one').click(); await expect(page.locator('[data-project-overview]')).toBeVisible();
    f.replacePromise(); await page.getByRole('button', { name: 'Back to commitment', exact: true }).click();
    await expect(reader(page)).toHaveCount(0); await expect(page.getByRole('alert')).toContainText('no longer available with the same identity');
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});
