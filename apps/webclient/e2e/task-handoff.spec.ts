import { createServer } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import { RECEPTION_TASK_HANDOFF_PATH, type TaskHandoffBatchCreateRequest } from '@recued/contracts';
import { createTaskHandoffHandler } from '../../../backend/server/src/ports/reception/handlers/task-handoff.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';
import { showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles' });

const startHandoffFixture = async (page: Page) => {
  let base = '';
  const fixture = await installTaskReaderFixture(page, { handoffBaseUrl: () => base });
  const handler = createTaskHandoffHandler(fixture.taskHandoffs!, {
    now: () => fixture.task().created_at, trustProxy: false, isPaused: () => false, retryAfterSeconds: () => undefined,
  });
  const server = createServer((req, res) => {
    if (req.url?.startsWith(`${RECEPTION_TASK_HANDOFF_PATH}/`)) { void handler(req, res); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP test listener');
  base = `http://127.0.0.1:${address.port}`;
  return { fixture, async close() {
    try { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
    finally { fixture.dispose(); }
  } };
};

test('offers a local task and reviews the recipient’s completion report as evidence', async ({ page }) => {
  const { fixture, close } = await startHandoffFixture(page);
  try {
    const morgan = await fixture.seedContact('morgan@example.test', 'Morgan');
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {
        throw new Error('Clipboard access denied');
      } } });
    });
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task/task-one`);
    const handoff = page.getByRole('region', { name: 'Task handoff' });
    const pick = handoff.getByRole('combobox', { name: 'Recipient' });
    const request = handoff.getByRole('button', { name: 'Request handoff' });
    const create = handoff.getByRole('button', { name: 'Create link' });
    const offer = async (name: string, note: string) => {
      await request.click();
      await expect(pick).toBeFocused();
      await expect(handoff.getByText('Plan launch <img src=x>', { exact: true })).toBeVisible();
      await expect(handoff.getByText(/Nov 1, 2026.*8:30 AM UTC/)).toBeVisible();
      await expect(create).toBeDisabled();
      await pick.fill(name);
      await handoff.getByRole('option', { name: new RegExp(name) }).click();
      await handoff.getByRole('textbox', { name: 'Note (optional)' }).fill(note);
      await create.click();
      await expect(handoff.getByText(new RegExp(`Awaiting response from ${name}`))).toBeVisible();
    };
    const copyLink = async () => {
      await handoff.getByRole('button', { name: 'Copy response link' }).click();
      const field = handoff.getByRole('textbox', { name: 'Response link' });
      await expect(field).toBeFocused();
      return field.inputValue();
    };
    await offer('Riley', 'Please handle the first draft.');
    const oldLink = await copyLink();
    await handoff.getByRole('button', { name: 'Revoke handoff' }).click();
    await expect(request).toBeFocused();
    await offer('Morgan', 'Please check the launch date.');
    await page.reload();
    await expect(handoff.getByText('Awaiting response from Morgan')).toBeVisible();
    const currentLink = await copyLink();
    expect(currentLink).not.toBe(oldLink);
    expect(fixture.task().assigned_contact_id).toBe(fixture.person.contact_id);

    const visitor = await page.context().newPage();
    await visitor.goto(oldLink);
    await expect(visitor.getByRole('heading', { name: 'This handoff is closed' })).toBeVisible();
    await visitor.goto(currentLink);
    await expect(visitor.getByText('Please check the launch date.')).toBeVisible();
    await expect(visitor.getByText(/Bring the launch agenda/)).toHaveCount(0);
    await visitor.getByRole('button', { name: 'Accept handoff' }).click();
    await expect(visitor.getByRole('heading', { name: 'Handoff accepted' })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(handoff.getByText('Handoff to Morgan accepted.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open contact Morgan' })).toBeVisible();
    await handoff.getByText('Handoff history', { exact: true }).click();
    await expect(handoff.getByRole('listitem').filter({ hasText: 'Morgan' })).toContainText('Accepted');
    await expect(handoff.getByRole('listitem').filter({ hasText: 'Riley' })).toContainText('Revoked');
    expect(fixture.task().assigned_contact_id).toBe(morgan.contact_id);

    const note = 'Checked the launch date and finished the <draft>.';
    await visitor.getByRole('textbox', { name: 'What did you complete?', exact: true }).fill(note);
    await visitor.getByRole('button', { name: 'Report done', exact: true }).click();
    await expect(visitor.getByRole('heading', { name: 'Completion reported', exact: true })).toBeVisible();
    await visitor.reload();
    await expect(visitor.getByRole('heading', { name: 'Completion reported', exact: true })).toBeVisible();
    await visitor.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(handoff.getByRole('heading', { name: 'Reported complete', exact: true })).toBeVisible();
    await expect(handoff.getByText(note, { exact: true })).toBeVisible();
    expect(fixture.task().done).toBe(false);

    const review = handoff.getByRole('button', { name: 'Review completion', exact: true });
    await review.click();
    const completion = page.getByRole('dialog', { name: 'Complete with evidence', exact: true });
    await expect(completion.getByLabel('Completion note')).toHaveValue(note);
    await completion.getByRole('button', { name: 'Complete task', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Task completions' })).toContainText(note);
    await expect(review).toHaveCount(0);
    expect(fixture.task().done).toBe(true);
  } finally {
    await close();
  }
});

test('shares selected tasks in one link and keeps each response on its original task', async ({ page }) => {
  const { fixture, close } = await startHandoffFixture(page);
  const requests: TaskHandoffBatchCreateRequest[] = [];
  let releaseReply: (() => void) | undefined;
  try {
    const morgan = await fixture.seedContact('morgan@example.test', 'Morgan');
    fixture.fixtureCaller(async (method, args) => {
      if (method !== 'work_entity.task.handoff.batch.create') return undefined;
      requests.push(args as unknown as TaskHandoffBatchCreateRequest);
      const result = fixture.taskHandoffs!.createBatch(requests.at(-1)!);
      if (requests.length !== 1) return { result };
      await new Promise<void>(resolve => { releaseReply = resolve; });
      return { error: { code: 'timeout', message: 'The create reply was lost.' } };
    });
    await page.goto(`${HARNESS_URL}?journey=verification#data/task`);
    await page.getByRole('button', { name: 'Select tasks', exact: true }).click();
    const selection = page.getByRole('region', { name: 'Task selection', exact: true });
    await selection.getByRole('button', { name: 'Select shown', exact: true }).click();
    await expect(selection).toContainText('2 tasks selected');
    await selection.getByText('More changes', { exact: true }).click();
    await selection.getByRole('button', { name: 'Hand off selected', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Hand off selected tasks', exact: true });
    const create = dialog.getByRole('button', { name: 'Create link', exact: true });
    await expect(dialog.getByText('Plan launch <img src=x>', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Other task', { exact: true })).toBeVisible();
    await expect(create).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'Recipient' }).fill('Morgan');
    await dialog.getByRole('option', { name: /Morgan/ }).click();
    const handoffNote = dialog.getByRole('textbox', { name: 'Note (optional)' });
    await handoffNote.fill('For the site visit.');
    await create.press('Enter');
    const creating = dialog.getByRole('button', { name: 'Creating link…', exact: true });
    await expect(creating).toBeFocused();
    await expect(creating).toBeDisabled();
    await expect.poll(() => typeof releaseReply).toBe('function');
    await page.keyboard.press('Enter');
    expect(requests).toHaveLength(1);
    releaseReply!();
    const retry = dialog.getByRole('button', { name: 'Retry create', exact: true });
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport();
    await expect(handoffNote).toBeDisabled();
    await expect(handoffNote).toHaveValue('For the site visit.');
    await page.keyboard.press('Enter');
    const result = dialog.getByRole('textbox', { name: 'Shared response link', exact: true });
    await expect(result).toBeFocused();
    const link = await showSecretLink(result, dialog.getByRole('button', { name: 'Show the link', exact: true }));
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(new URL(link).pathname).toMatch(/\/task-handoff\/batch\/[A-Za-z0-9_-]+$/);
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();

    const visitor = await page.context().newPage();
    await visitor.goto(link);
    const first = visitor.getByRole('region', { name: 'Plan launch <img src=x>', exact: true });
    const second = visitor.getByRole('region', { name: 'Other task', exact: true });
    await expect(visitor.getByText('For the site visit.', { exact: true })).toBeVisible();
    await expect(visitor.getByText(/Bring the launch agenda/)).toHaveCount(0);
    await first.getByRole('button', { name: 'Accept handoff', exact: true }).click();
    await second.getByRole('button', { name: 'Decline handoff', exact: true }).click();
    await expect(second.getByText('Handoff declined', { exact: true })).toBeVisible();
    const note = 'The first inspection is complete.';
    await first.getByRole('textbox', { name: 'What did you complete?', exact: true }).fill(note);
    await first.getByRole('button', { name: 'Report done', exact: true }).click();
    await expect(first.getByText('Completion reported', { exact: true })).toBeVisible();
    expect(fixture.task().assigned_contact_id).toBe(morgan.contact_id);
    expect(fixture.task('task-two').assigned_contact_id).toBeUndefined();
    expect(fixture.task().done).toBe(false);

    await page.goto(`${HARNESS_URL}?journey=verification#data/task/task-one`);
    const handoff = page.getByRole('region', { name: 'Task handoff', exact: true });
    await expect(handoff.getByRole('button', { name: 'Copy shared response link', exact: true })).toBeVisible();
    await handoff.getByRole('button', { name: 'Review completion', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Complete with evidence', exact: true }).getByLabel('Completion note')).toHaveValue(note);
    await visitor.close();
  } finally { releaseReply?.(); await close(); }
});
