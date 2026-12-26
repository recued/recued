import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { VISITOR_LOOKUP_DEFAULT_TTL_MS, type IntakeFormConfig } from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createInboundFileCollection } from '../../../backend/server/src/collections/file/inbound-file-collection.js';
import { deriveFormSubmissionPiiKeyFromSubDek } from '../../../backend/server/src/ports/reception/form-pii.js';
import { createReceptionPortHandler } from '../../../backend/server/src/ports/reception/handler.js';
import { createInMemoryIntakeFormNonceStore } from '../../../backend/server/src/ports/reception/handlers/intake-form.js';
import { openReceptionRecordBlob } from '../../../backend/server/src/ports/reception/open-reception-record.js';
import type { ReceptionOutputBlock } from '../../../backend/server/src/ports/reception/handlers/reception-page-render.js';
import { createReceptionRateLimiter } from '../../../backend/server/src/ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../../../backend/server/src/ports/reception/registry-cache.js';
import { computeBearerHmac, deriveReceptionPepper } from '../../../backend/server/src/ports/reception/server-secret-pepper.js';
import { createEncryptedBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import { createPublicEndpointRegistryStore } from '../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { createReceptionFormSubmissionStore } from '../../../backend/server/src/storage/reception-form-store.js';
import { createIntakeDraftStore } from '../../../backend/server/src/storage/reception-intake-drafts.js';
import { createReceptionManageCredentialStore } from '../../../backend/server/src/storage/reception-manage-credential-store.js';
import { ensureReceptionSchema } from '../../../backend/server/src/storage/reception-store.js';

test.use({ javaScriptEnabled: false, viewport: { width: 1440, height: 800 } });

const checkoutUrl = 'https://example.test/checkout';

const startIntake = async ({
  withReceipt = false, withAttachment = false, withRequestTypes = false, withItems = false, result,
}: {
  withReceipt?: boolean; withAttachment?: boolean; withRequestTypes?: boolean; withItems?: boolean;
  /** What a recipe shows on the page after sending, and on the one behind the status link. */
  result?: ReadonlyArray<ReceptionOutputBlock>;
} = {}) => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const registry = createPublicEndpointRegistryStore(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const credentials = createReceptionManageCredentialStore(db);
  const cache = createReceptionRegistryCache();
  const limiter = createReceptionRateLimiter({ db });
  const nonce = createInMemoryIntakeFormNonceStore();
  const key = deriveFormSubmissionPiiKeyFromSubDek(new Uint8Array(32).fill(0x43));
  const drafts = createIntakeDraftStore(db, () => key);
  const pepper = deriveReceptionPepper(Buffer.alloc(32, 0x59));
  const endpointId = 'ep-public-intake';
  const bearer = 'fixture-intake-bearer';
  let now = Date.UTC(2026, 10, 24, 16);
  const config: IntakeFormConfig = {
    display_name: 'Northwind Studio',
    instructions: 'Tell us about your project so we can respond with next steps.',
    submit_button_label: 'Send request',
    success_message: 'We received your request.',
    form_definition: {
      form_definition_id: 'project-intake',
      ...(withRequestTypes ? { request_type_field: 'project_kind' } : {}),
      fields: [
        { name: 'your_name', type: 'text', label: 'Your name', required: true },
        { name: 'website', type: 'text', label: 'Website', required: false },
        {
          name: 'project_kind', type: 'enum', label: 'Project type', required: true,
          values: ['commercial', 'residential'], value_labels: { commercial: 'Commercial', residential: 'Residential' },
        },
        { name: 'target_date', type: 'date', label: 'Target start date', required: withRequestTypes,
          ...(withRequestTypes ? { show_for_request_type: 'residential' } : {}) },
        { name: 'budget', type: 'number', label: 'Estimated budget', required: withRequestTypes,
          ...(withRequestTypes ? { show_for_request_type: 'commercial' } : {}) },
        { name: 'callback_time', type: 'datetime', label: 'Preferred callback time', required: false },
        { name: 'notes', type: 'textarea', label: 'Project details', required: true },
        ...(withItems ? [{ name: 'requested_items', type: 'requested_items' as const, label: 'Requested items', required: false }] : []),
        { name: 'contact_ok', type: 'boolean', label: 'You may contact me about this request', required: false },
        ...(withAttachment ? [{ name: 'floor_plan', type: 'file' as const, label: 'Floor plan', required: true,
          ...(withRequestTypes ? { show_for_request_type: 'commercial' } : {}) }] : []),
      ],
    },
    submission_processing_rule: {
      target_kind: 'task',
      fields_to_include_in_target: ['your_name', 'notes', ...(withItems ? ['requested_items'] : [])],
      fields_to_attach_as_metadata: ['project_kind', 'target_date', 'budget', 'callback_time', 'contact_ok',
        ...(withAttachment ? ['floor_plan'] : [])],
    },
    anti_spam: { honeypot_fields: ['website'], rate_limit_per_ip: 5, require_proof_of_work: false, require_captcha: false },
    required_visitor_fields: { email: 'required' },
    ...(withReceipt ? {
      visitor_receipt: { enabled: true },
      visitor_lookup: { enabled: true, expiry: { mode: 'fixed' as const, ttl_ms: VISITOR_LOOKUP_DEFAULT_TTL_MS } },
    } : {}),
  };
  const binding = {
    version: 1 as const, form_definition_id: config.form_definition.form_definition_id,
    recipe_id: 'fixture-intake-recipe', recipe_version: 1, pair_revision: `d200-pair-v1-${'a'.repeat(64)}` as const,
  };
  registry.create({
    endpoint_id: endpointId, kind: 'intake_form',
    packet_declaration: {
      packet_kind: 'intake_form_packet', source_query_ref: { kind: 'reception_form_definition', form_definition_id: binding.form_definition_id },
    },
    bearer_secret_hmac: computeBearerHmac(bearer, pepper), created_at: now, created_by_client_id: 'fixture',
    expires_at: now + 2 * 86_400_000, long_lived_acknowledged_at: null, metadata: { ...config },
  });
  registry.enable(endpointId, now);
  const auditLog = { logActivity: async () => undefined } as unknown as AuditLogStore;
  const scratchRoot = withAttachment ? mkdtempSync(join(tmpdir(), 'reception-intake-e2e-')) : undefined;
  const blobs = scratchRoot ? createEncryptedBlobStore(join(scratchRoot, 'cas'), () => key) : undefined;
  const files = blobs ? createInboundFileCollection({
    db, blobs, slug: 'received', bus: createWarehouseEventBus(),
    gate: createStorageGate({ quota: 16 * 1024 * 1024, reservePct: 0, surface: 'collection:file:received' }),
  }) : undefined;
  let runs = 0;
  let arrivals = 0;
  const handler = createReceptionPortHandler({
    getStore: () => registry, getCache: () => cache, getRateLimiter: () => limiter, getPepper: () => pepper, now: () => now,
    getIntakeFormSubmissionStore: () => submissions, getIntakeFormNonceStore: () => nonce,
    getIntakeFormSubmissionPiiKey: () => key, auditLog,
    intakeFormDrafts: drafts,
    ...(scratchRoot && blobs && files ? { intakeAttachmentStorage: { db, scratchRoot, blobs, files } } : {}),
    warehouseBus: { emit: () => { arrivals++; } },
    getReceptionManageCredentialStore: () => credentials,
    resolveIntakeFormRecipePair: () => ({ kind: 'ready', binding, renders_response: withReceipt, uses_ai: true }),
    coordinateIntakeFormPairedRun: async () => {
      runs++;
      return withReceipt
        ? { kind: 'completed', render: result ?? [{ type: 'link_button', data: [{ label: 'Checkout', url: checkoutUrl }] }] }
        : { kind: 'held' };
    },
    ...(result ? { runReceptionLookupRecipe: async () => ({ kind: 'completed' as const, render: result, uses_ai: false }) } : {}),
  });
  const server = createServer((req, res) => {
    void handler(req, res).catch(() => { res.statusCode = 500; res.end(); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Intake listener did not start');
  return {
    url: `http://127.0.0.1:${address.port}/reception/intake/${endpointId}?t=${bearer}`,
    advance: (ms: number) => { now += ms; },
    activity: () => ({ runs, arrivals, submissions: submissions.listPendingForEndpoint(endpointId).length }),
    accessLog: () => registry.readAccessLog({ endpoint_id: endpointId }),
    draftRows: () => db.prepare('SELECT * FROM reception_intake_draft').all(),
    draftAnswers: async () => {
      const ref = db.prepare('SELECT * FROM reception_intake_draft').get() as Parameters<typeof drafts.load>[0];
      return drafts.load(ref, now);
    },
    submittedDefinition: () => submissions.listPendingForEndpoint(endpointId)[0]?.metadata.definition_snapshot,
    attachment: (fileId: string) => files?.readBytes(fileId),
    values: async () => {
      const rows = submissions.listPendingForEndpoint(endpointId);
      expect(rows).toHaveLength(1);
      return openReceptionRecordBlob({ key, row: rows[0]! });
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      db.close();
      if (scratchRoot) rmSync(scratchRoot, { recursive: true, force: true });
    },
  };
};

test.describe('Requested items', () => {
  test.use({ javaScriptEnabled: true });

  test('saves added rows in a draft and submits them in order alongside an attachment', async ({ page }) => {
    const intake = await startIntake({ withItems: true, withAttachment: true, withReceipt: true });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      expect((await page.goto(intake.url))?.status()).toBe(200);
      const items = page.getByRole('group', { name: 'Requested items' });
      const add = items.getByRole('button', { name: 'Add item' });
      const item = (index: number) => items.getByRole('group', { name: `Item ${index}`, exact: true });
      const description = (index: number) => item(index).getByLabel('Description');
      const quantity = (index: number) => item(index).getByLabel('Quantity');
      await page.getByLabel(/^Your name/).fill('Morgan');
      await page.getByLabel(/^Email/).fill('morgan@example.test');
      await page.getByLabel(/^Project type/).selectOption('commercial');
      await page.getByLabel(/^Project details/).fill('Please quote these.');
      await description(1).fill('Outdoor signs');
      await quantity(1).fill('3');
      await add.press('Enter');
      await expect(description(2)).toBeFocused();
      await description(2).fill('Removed item');
      await add.click();
      await description(3).fill('Labels & decals');
      await item(2).getByRole('button', { name: 'Remove item 2' }).click();
      await expect(description(2)).toBeFocused();
      await expect(description(2)).toHaveValue('Labels & decals');

      await page.getByRole('button', { name: 'Save for later' }).click();
      await page.getByRole('link', { name: 'Resume your form' }).click();
      await expect(quantity(1)).toHaveValue('3');
      await expect(description(2)).toHaveValue('Labels & decals');
      await expect(quantity(2)).toHaveValue('');
      await quantity(2).fill('20');
      await page.getByLabel(/^Floor plan/).setInputFiles({
        name: 'specs.txt', mimeType: 'text/plain', buffer: Buffer.from('Sign and label sizes'),
      });
      await page.getByRole('button', { name: 'Send request' }).click();
      await expect(page.getByText('3 × Outdoor signs, 20 × Labels & decals', { exact: true })).toBeVisible();
      const submitted = await intake.values();
      expect(submitted.fields.requested_items).toEqual([
        { description: 'Outdoor signs', quantity: 3 },
        { description: 'Labels & decals', quantity: 20 },
      ]);
      expect(intake.draftRows()).toHaveLength(0);
    } finally {
      await intake.close();
    }
  });
});

test('changing a resumed request type drops inactive answers and submits only its own questions', async ({ page }) => {
  const intake = await startIntake({ withReceipt: true, withAttachment: true, withRequestTypes: true });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(intake.url);
    const type = page.getByRole('combobox', { name: /Project type/ });
    const budget = page.getByLabel(/Estimated budget/);
    const startDate = page.getByLabel(/Target start date/);
    await expect(page.getByLabel(/Your name/)).toHaveCount(0);
    await type.selectOption('commercial');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(budget).toBeVisible();
    await expect(startDate).toHaveCount(0);
    await page.getByLabel(/Your name/).fill('Morgan');
    await page.getByLabel(/^Email/).fill('morgan@example.test');
    await page.getByLabel(/Project details/).fill('Keep this description');
    await budget.fill('6200');
    await page.getByRole('button', { name: 'Save for later' }).click();
    const resume = new URL((await page.getByRole('link', { name: 'Resume your form' }).getAttribute('href'))!, intake.url);
    await page.goto(resume.href);
    await expect(budget).toHaveValue('6200');

    await type.selectOption('residential');
    await page.getByRole('button', { name: 'Update questions' }).click();
    await expect(startDate).toBeVisible();
    await expect(budget).toHaveCount(0);
    await expect(page.getByLabel(/Floor plan/)).toHaveCount(0);
    await expect(page.getByLabel(/Project details/)).toHaveValue('Keep this description');
    expect(await intake.draftAnswers()).toEqual({
      visitor_email: 'morgan@example.test',
      fields: expect.objectContaining({ project_kind: 'residential', notes: 'Keep this description' }),
    });
    expect((await intake.draftAnswers())?.fields).not.toHaveProperty('budget');
    expect(intake.activity()).toEqual({ arrivals: 0, runs: 0, submissions: 0 });

    await page.goto(resume.href);
    await expect(type).toHaveValue('residential');
    const nonce = await page.locator('input[name="form_nonce"]').inputValue();
    const sent = await page.request.post(resume.href, { headers: { Origin: resume.origin }, multipart: {
      form_nonce: nonce, project_kind: 'residential', visitor_email: 'morgan@example.test',
      your_name: 'Morgan', notes: 'Keep this description', target_date: '2026-12-07', budget: '9999',
    } });
    expect(sent.status()).toBe(200);
    const confirmation = await sent.text();
    expect(confirmation).toContain('Your receipt');
    expect(confirmation).toContain('Target start date');
    expect(confirmation).not.toContain('Estimated budget');
    expect(await intake.values()).toEqual({ visitor_email: 'morgan@example.test',
      fields: { project_kind: 'residential', your_name: 'Morgan', notes: 'Keep this description', target_date: '2026-12-07' } });
    expect(intake.submittedDefinition()).toMatchObject({ fields: expect.arrayContaining([
      expect.objectContaining({ name: 'project_kind', values: ['residential'] }),
      expect.objectContaining({ name: 'target_date', required: true }),
    ]) });
    expect((intake.submittedDefinition() as { fields: Array<{ name: string }> }).fields.map(field => field.name))
      .not.toContain('budget');
    expect(intake.activity()).toEqual({ arrivals: 1, runs: 1, submissions: 1 });
    expect(intake.draftRows()).toHaveLength(0);
  } finally {
    await intake.close();
  }
});

test('the AI disclosure accompanies a native keyboard submit and mixed fields persist in their configured order', async ({ page }) => {
  const intake = await startIntake();
  try {
    expect((await page.goto(intake.url))?.status()).toBe(200);
    const notice = 'This form uses AI to process what you send.';
    const send = page.getByRole('button', { name: 'Send request', exact: true });
    await expect(page.getByText(notice, { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect(send).toHaveAccessibleDescription(notice);

    const fields = {
      your_name: 'Morgan Álvarez', project_kind: 'commercial', target_date: '2026-12-07',
      budget: '9200.5', callback_time: '2026-12-04T10:30', notes: 'Design review for the café.', contact_ok: 'true',
    };
    const email = 'morgan@example.test';
    await page.getByLabel(/^Email/).fill(email);
    await page.getByLabel(/^Your name/).fill(fields.your_name);
    await page.getByLabel(/^Project type/).selectOption({ label: 'Commercial' });
    await page.getByLabel('Target start date', { exact: true }).fill(fields.target_date);
    await page.getByLabel('Estimated budget', { exact: true }).fill(fields.budget);
    await page.getByLabel('Preferred callback time', { exact: true }).fill(fields.callback_time);
    await page.getByLabel(/^Project details/).fill(fields.notes);
    await page.getByRole('checkbox', { name: 'You may contact me about this request' }).press('Space');

    const submitted = page.waitForResponse(response => response.request().method() === 'POST');
    await send.press('Enter');
    const response = await submitted;
    expect(response.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Submission received', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Your receipt' })).toHaveCount(0);
    const posted = new URLSearchParams(response.request().postData()!);
    expect(posted.get('form_nonce')).toBeTruthy();
    posted.delete('form_nonce');
    expect([...posted.entries()]).toEqual(Object.entries({ website: '', visitor_email: email, ...fields }));
    expect(await intake.values()).toEqual({ visitor_email: email, fields: { ...fields, contact_ok: true } });
  } finally {
    await intake.close();
  }
});

test('an unfinished request resumes privately and is submitted once with a fresh file selection', async ({ page, context }) => {
  const intake = await startIntake({ withAttachment: true });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.goto(intake.url))?.status()).toBe(200);
    const name = 'Morgan "<studio>"';
    const notes = '\nNew drawing </textarea> for the café.';
    const email = 'morgan@example.test';
    const file = { name: 'private-plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nVisitor plan') };
    await page.getByLabel(/^Your name/).fill(name);
    await page.getByLabel(/^Project details/).fill(notes);
    await page.getByLabel(/^Project type/).selectOption('commercial');
    await page.getByLabel('Target start date').fill('2026-12-07');
    await page.getByLabel('Estimated budget').fill('9200.5');
    await page.getByLabel('Preferred callback time').fill('2026-12-04T10:30');
    await page.getByRole('checkbox', { name: 'You may contact me about this request' }).check();
    await page.getByLabel(/^Floor plan/).setInputFiles(file);

    const saving = page.waitForResponse(response => response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save for later' }).press('Enter');
    const saved = await saving;
    expect(saved.status()).toBe(200);
    expect(saved.request().headers()['content-type']).toContain('application/x-www-form-urlencoded');
    expect(saved.request().postData()).not.toContain('Visitor plan');
    await expect(page.getByRole('heading', { name: 'Draft saved' })).toBeVisible();
    expect(intake.activity()).toEqual({ arrivals: 0, runs: 0, submissions: 0 });
    expect(intake.draftRows()).toHaveLength(1);
    const link = page.getByRole('link', { name: 'Resume your form' });
    const resumeUrl = new URL((await link.getAttribute('href'))!, intake.url);
    const token = resumeUrl.searchParams.get('intake_draft')!;
    for (const secret of [token, name, 'New drawing', file.name]) {
      expect(JSON.stringify(intake.draftRows())).not.toContain(secret);
    }

    const other = await context.newPage();
    await other.goto(intake.url);
    await expect(other.getByLabel(/^Your name/)).toHaveValue('');
    const tampered = new URL(resumeUrl);
    tampered.searchParams.set('intake_draft', 'q'.repeat(43));
    expect((await other.goto(tampered.href))?.status()).toBe(410);

    intake.advance(31 * 60_000);
    const reopened = page.waitForResponse(response => response.url() === resumeUrl.href);
    await link.press('Enter');
    const resumed = await reopened;
    expect(resumed.status()).toBe(200);
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /script-src 'none'/);
    expect(resumed.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page.getByLabel(/^Your name/)).toHaveValue(name);
    await expect(page.getByLabel(/^Project details/)).toHaveValue(notes);
    await expect(page.getByLabel(/^Project type/)).toHaveValue('commercial');
    await expect(page.getByLabel('Target start date')).toHaveValue('2026-12-07');
    await expect(page.getByLabel('Estimated budget')).toHaveValue('9200.5');
    await expect(page.getByLabel('Preferred callback time')).toHaveValue('2026-12-04T10:30');
    await expect(page.getByRole('checkbox', { name: 'You may contact me about this request' })).toBeChecked();
    await expect(page.getByLabel(/^Floor plan/)).toHaveValue('');
    await expect(page.getByText('Choose the required file before sending.', { exact: false })).toBeVisible();
    expect(JSON.stringify(intake.accessLog())).not.toContain(token);

    expect((await other.goto(resumeUrl.href))?.status()).toBe(200);
    for (const form of [page, other]) {
      await form.getByLabel(/^Email/).fill(email);
      await form.getByLabel(/^Floor plan/).setInputFiles(file);
    }
    const submit = (form: typeof page) => Promise.all([
      form.waitForResponse(response => response.request().method() === 'POST'),
      form.getByRole('button', { name: 'Send request' }).press('Enter'),
    ]).then(([response]) => response.status());
    expect((await Promise.all([submit(page), submit(other)])).sort()).toEqual([200, 409]);
    expect(intake.activity()).toMatchObject({ runs: 1, submissions: 1 });
    const submitted = await intake.values();
    expect(submitted).toEqual({ visitor_email: email, fields: {
      your_name: name, notes: notes.replaceAll('\n', '\r\n'), project_kind: 'commercial', target_date: '2026-12-07',
      budget: '9200.5', callback_time: '2026-12-04T10:30', contact_ok: true, floor_plan: expect.any(String),
    } });
    expect((await intake.attachment(String(submitted.fields.floor_plan)))?.bytes).toEqual(file.buffer);
    expect(intake.draftRows()).toHaveLength(0);
    expect((await other.goto(resumeUrl.href))?.status()).toBe(410);
  } finally {
    await intake.close();
  }
});

test('an intake receipt keeps checkout first and opens the matching request status by keyboard', async ({ page, browserName }) => {
  const intake = await startIntake({ withReceipt: true });
  try {
    await page.setViewportSize({ width: 1280, height: 620 });
    expect((await page.goto(intake.url))?.status()).toBe(200);
    const notes = 'Please use the service entrance.\nBring the revised floor plan.';
    await page.getByLabel(/^Email/).fill('morgan@example.test');
    await page.getByLabel(/^Your name/).fill('Morgan Álvarez');
    await page.getByLabel(/^Project type/).selectOption({ label: 'Commercial' });
    await page.getByLabel(/^Project details/).fill(notes);

    const submitted = page.waitForResponse(response => response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send request', exact: true }).press('Enter');
    expect((await submitted).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Submission received', level: 1 })).toBeVisible();
    const receipt = page.getByRole('region', { name: 'Your receipt' });
    await expect(receipt.getByText(notes, { exact: true })).toBeVisible();
    const referenceId = await receipt.locator('code').innerText();
    const statusLink = receipt.getByRole('link', { name: 'Check request status', exact: true });
    await expect(statusLink).toHaveAccessibleDescription('Save this link to check again later.');
    await expect(statusLink).toHaveAttribute('href', /^\/reception\/lookup\/recued_manage_/);
    const statusUrl = new URL((await statusLink.getAttribute('href'))!, intake.url).href;
    const checkout = page.getByRole('link', { name: 'Checkout', exact: true });
    await expect(checkout).toHaveAttribute('href', checkoutUrl);

    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(tab);
    await expect(checkout).toBeFocused();
    await page.keyboard.press(tab);
    await expect(statusLink).toBeFocused();
    const opened = page.waitForResponse(response => response.url() === statusUrl && response.request().isNavigationRequest());
    await page.keyboard.press('Enter');
    expect((await opened).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Your request', level: 1 })).toBeVisible();
    await expect(page.getByText(referenceId, { exact: true })).toBeVisible();
    await expect(page.getByText('We have your request. Nothing has been decided yet.', { exact: true })).toBeVisible();
    await expect(page.getByText(notes, { exact: true })).toHaveCount(0);
  } finally {
    await intake.close();
  }
});

test('on a phone a wide table keeps its words whole and scrolls in the card, after sending and behind the status link', async ({ page, browserName }) => {
  const orders = ['Order', 'Placed', 'Items', 'Status', 'Delivered by', 'Total'];
  const code = '7f3a9c2be44d41f0a1b2c3d4e5f60718'.repeat(2);
  const intake = await startIntake({ withReceipt: true, result: [
    { type: 'table', label: 'Your orders', data: { columns: orders.map((label, index) => ({ field: `f${index}`, label })),
      rows: [{ f0: 'A20412', f1: 'December', f2: 'Walnut dining table, six chairs', f3: 'Being delivered', f4: 'Northwind Logistics', f5: '$1,240.11' }] } },
    { type: 'checklist', data: { title: 'Documents', items: [{ label: 'Signed form', status: 'ok' }] } },
    { type: 'text', data: `Your code is ${code}` },
  ] });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(intake.url);
    await page.getByLabel(/^Email/).fill('morgan@example.test');
    await page.getByLabel(/^Your name/).fill('Morgan Álvarez');
    await page.getByLabel(/^Project type/).selectOption({ label: 'Commercial' });
    await page.getByLabel(/^Project details/).fill('Six chairs and a table.');
    await page.getByRole('button', { name: 'Send request', exact: true }).click();
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    for (const title of ['Submission received', 'Your request']) {
      if (title === 'Your request') await page.getByRole('link', { name: 'Check request status', exact: true }).click();
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      const table = page.getByRole('region', { name: 'Your orders' });
      expect(await table.evaluate(box => {
        const cut: string[] = [], texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode(); text; text = texts.nextNode()) for (const word of text.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange(); range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length);
          if (new Set([...range.getClientRects()].map(line => Math.round(line.top))).size > 1) cut.push(word[0]);
        }
        return cut;
      }), title).toEqual([]);
      // Nothing sticks out of the card, which would cut it off.
      const card = (await page.locator('.rcp-card').boundingBox())!;
      const end = await page.getByText(code).evaluate(line => { const range = document.createRange(); range.selectNodeContents(line); return range.getBoundingClientRect().right; });
      expect(end, title).toBeLessThanOrEqual(card.x + card.width);
      expect((await page.getByRole('img', { name: 'Success' }).boundingBox())!.width, title).toBeLessThanOrEqual(20);
      // The last column is there for a keyboard too.
      const total = page.getByRole('cell', { name: '$1,240.11', exact: true });
      await expect(total).not.toBeInViewport({ ratio: 0.99 });
      await page.keyboard.press(tab);
      await expect(table).toBeFocused();
      await expect(async () => {
        await page.keyboard.press('ArrowRight', { delay: 100 });
        await expect(total).toBeInViewport({ ratio: 0.99, timeout: 200 });
      }).toPass();
    }
  } finally {
    await intake.close();
  }
});
