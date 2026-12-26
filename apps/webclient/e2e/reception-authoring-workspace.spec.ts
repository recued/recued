import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  BookingCoverApplyRequest, BookingWaitlistOffer, BookingWaitlistView, EndpointSummary, IntakeFormConfig, MailDraft, MailDraftCreateRequest,
  ReceptionEndpointCreateInput, ReceptionEndpointPreviewInput, ReceptionEndpointSetCalendarCheckInput,
} from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { createPreviewHashStore } from '../../../backend/server/src/ports/reception/preview-hash.js';
import { createPublicEndpointRegistryStore } from '../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { ensureReceptionSchema } from '../../../backend/server/src/storage/reception-store.js';
import { installAuthoringPage, goAuthoring, fillAuthoring, authoringRoot, authoringField, authoringAction } from './helpers/reception-authoring.js';
import { CONSULTATION, endpointPage, endpointCount, goEndpoints, holdEndpoint, releaseEndpoint, failEndpoint } from './helpers/reception-endpoints.js';
test.beforeEach(async ({ page }) => installAuthoringPage(page));
const pending = (page: Page, method: string) => expect.poll(() => page.evaluate(method => (window as any).__endpoints.pending(method), method)).toBe(1);
async function readyForm(page: Page, kind: 'scheduling_link' | 'intake_form' | 'drop_link' | 'approval_link' = 'scheduling_link') {
  await goAuthoring(page, kind); await fillAuthoring(page, kind);
  if (kind === 'approval_link') await authoringField(page, 'context_raw.summary').fill('Three drawings, followed by a planning call.');
}
async function accountFocus(page: Page) { await page.locator('[data-recued-account-menu-trigger]').click(); const close = page.locator('[data-recued-account-menu-close]'); await close.focus(); return close; }

for (const kind of ['scheduling_link', 'intake_form', 'drop_link', 'approval_link'] as const) test(`${kind} creates the reviewed configuration and opens its one-shot share cards`, async ({ page }) => {
  await readyForm(page, kind); await authoringAction(page, 'submit').click();
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText(kind === 'scheduling_link' ? 'Customer project' : 'created-1');
  await expect(endpointPage(page).locator('.reception-detail')).toHaveAttribute('data-detail-endpoint-id', 'created-1');
  await expect(endpointPage(page).locator('.reception-share-snippet').first()).toContainText('created-once');
  const calls = await page.evaluate(() => (window as any).__endpoints.calls);
  const preview = calls.find((c: any) => c.method === 'reception.endpoint.preview_draft')!.args;
  const create = calls.find((c: any) => c.method === 'reception.endpoint.create')!.args;
  expect(create.kind).toBe(kind); expect(create.metadata).toEqual(preview.metadata); expect(create.packet_declaration).toEqual(preview.packet_declaration);
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(1); expect(await endpointCount(page, 'execute')).toBe(0);
});

test('saves the visitor update opt-in and can switch it off on the same form', async ({ page }) => {
  await readyForm(page, 'intake_form');
  const toggle = authoringRoot(page).getByRole('checkbox', { name: 'Let visitors add details after submitting' });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await authoringAction(page, 'submit').click();
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('created-1');
  const calls = await page.evaluate(() => (window as unknown as { __endpoints: { calls: Array<{
    method: string; args: ReceptionEndpointCreateInput;
  }> } }).__endpoints.calls);
  for (const method of ['reception.endpoint.preview_draft', 'reception.endpoint.create']) {
    expect(calls.find(call => call.method === method)?.args.metadata).toMatchObject({ allow_additional_details: true });
  }
  await endpointPage(page).getByRole('button', { name: 'Turn off visitor updates' }).click();
  await expect(endpointPage(page).getByRole('button', { name: 'Allow visitor updates' })).toBeEnabled();
  const updates = await page.evaluate(() => (window as unknown as { __endpoints: { calls: Array<{
    method: string; args: unknown;
  }> } }).__endpoints.calls.filter(call => call.method === 'reception.endpoint.set_intake_details').map(call => call.args));
  expect(updates).toEqual([{ endpoint_id: 'created-1', allow_additional_details: false }]);
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(1);
});

test('duplicates an intake form into a new link with separate response routing', async ({ page }) => {
  type FixtureWindow = Window & { __endpoints?: {
    endpoints: EndpointSummary[];
    calls: Array<{ method: string; args: unknown }>;
  } };
  const source = {
    display_name: 'Client onboarding',
    instructions: 'Tell us how we can help.',
    template_ref: 'client-onboarding',
    form_definition: {
      form_definition_id: 'customer-project',
      request_type_field: 'request_type',
      fields: [
        { name: 'request_type', label: 'Request type', type: 'enum', required: true,
          values: ['design', 'support'], value_labels: { design: 'Design project', support: 'Support request' } },
        { name: 'brief', label: 'Project brief', type: 'file', required: true, show_for_request_type: 'design' },
      ],
      user_only_field_names: ['review_notes'],
    },
    submission_processing_rule: {
      target_kind: 'task', fields_to_include_in_target: ['request_type'], fields_to_attach_as_metadata: ['brief'],
    },
    anti_spam: {
      honeypot_fields: [], rate_limit_per_ip: 4, require_proof_of_work: false, require_captcha: false,
      known_domain_allowlist: ['example.test'],
    },
    required_visitor_fields: { email: 'required' },
    visitor_receipt: { enabled: true, via: 'email' },
  } satisfies IntakeFormConfig;
  const id = 'customer-intake';
  await goEndpoints(page, '', id);
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText(id);
  await page.evaluate(({ id, source }) => {
    const { endpoints } = (window as FixtureWindow).__endpoints!;
    const index = endpoints.findIndex(endpoint => endpoint.endpoint_id === id);
    endpoints[index] = { ...endpoints[index]!, metadata: source };
    window.__app.fireMessage({
      type: 'server_event', event: { kind: 'reception.endpoint_changed', op: 'create', endpoint_id: id, cursor: Date.now() },
    });
  }, { id, source });

  await endpointPage(page).getByRole('button', { name: 'Duplicate form', exact: true }).click();
  const authoring = authoringRoot(page);
  await expect(authoring.getByRole('heading', { name: 'New intake form', exact: true })).toBeVisible();
  const displayName = authoringField(page, 'display_name');
  await expect(displayName).toHaveValue('Client onboarding (copy)');
  await expect(authoring.getByRole('combobox', { name: 'After approval' })).toHaveValue('form_response');
  expect(await endpointCount(page, 'reception.endpoint.preview_draft')).toBe(0);
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);

  await displayName.fill('Second project onboarding');
  await authoring.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('created-1');
  await expect(endpointPage(page).locator('.reception-share-snippet').first()).toContainText('/reception/created/created-1');
  const { calls, original } = await page.evaluate(id => {
    const { calls, endpoints } = (window as FixtureWindow).__endpoints!;
    return { calls, original: endpoints.find(endpoint => endpoint.endpoint_id === id) };
  }, id);
  const creates = calls.filter(call => call.method === 'reception.endpoint.create');
  expect(creates).toHaveLength(1);
  const { metadata, packet_declaration } = creates[0]!.args as ReceptionEndpointCreateInput;
  const definition = metadata?.form_definition as IntakeFormConfig['form_definition'] | undefined;
  const definitionId = definition?.form_definition_id;
  expect(definitionId).toMatch(/^form-/);
  expect(packet_declaration.source_query_ref).toEqual({ kind: 'reception_form_definition', form_definition_id: definitionId });
  expect(metadata).toMatchObject({
    display_name: 'Second project onboarding',
    instructions: source.instructions,
    form_definition: { ...source.form_definition, form_definition_id: definitionId },
    anti_spam: source.anti_spam,
    required_visitor_fields: source.required_visitor_fields,
    submission_processing_rule: {
      target_kind: 'form_response', fields_to_include_in_target: [], fields_to_attach_as_metadata: [],
    },
  });
  expect(metadata).not.toHaveProperty('template_ref');
  expect(metadata).not.toHaveProperty('visitor_receipt');
  expect(original?.metadata).toEqual(source);
});

test('saves and updates a booking link’s availability settings', async ({ page }) => {
  await readyForm(page);
  const calendarCheck = authoringRoot(page).getByRole('checkbox', { name: 'Check my Recued calendar' });
  await expect(calendarCheck).toBeVisible();
  await expect(calendarCheck).not.toBeChecked();
  await calendarCheck.check();
  const singleBooking = authoringRoot(page).getByRole('checkbox', { name: 'One booking at a time' });
  await expect(singleBooking).not.toBeChecked();
  await singleBooking.check();
  const outlook = authoringRoot(page).getByRole('combobox', { name: 'Outlook calendar' });
  await expect(outlook).toHaveValue('');
  await outlook.selectOption({ label: 'Work · outlook-work' });
  await authoringAction(page, 'submit').click();
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('Customer project');
  const button = endpointPage(page).getByRole('button', { name: 'Turn off Calendar check' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(endpointPage(page).getByRole('button', { name: 'Check my Recued calendar' })).toBeEnabled();
  const savedCalendar = endpointPage(page).getByRole('combobox', { name: 'Outlook calendar' });
  const saveCalendar = endpointPage(page).getByRole('button', { name: 'Save Outlook calendar' });
  await expect(savedCalendar.locator('option:checked')).toHaveText('Work · outlook-work');
  await savedCalendar.selectOption({ label: 'Personal · outlook-work' });
  await saveCalendar.click();
  await expect(saveCalendar).toBeEnabled();
  await expect(savedCalendar.locator('option:checked')).toHaveText('Personal · outlook-work');
  await savedCalendar.selectOption('');
  await saveCalendar.click();
  await expect(saveCalendar).toBeEnabled();
  await expect(savedCalendar.locator('option:checked')).toHaveText('No Outlook calendar');
  await endpointPage(page).getByRole('button', { name: 'Allow overlapping bookings' }).click();
  await expect(endpointPage(page).getByRole('button', { name: 'Enable one booking at a time' })).toBeEnabled();

  const calls = await page.evaluate(() => (window as any).__endpoints.calls);
  const work = { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'work-calendar' };
  for (const method of ['reception.endpoint.preview_draft', 'reception.endpoint.create']) {
    expect(calls.find((call: any) => call.method === method).args.metadata)
      .toMatchObject({ check_local_calendar: true, one_booking_at_a_time: true, outlook_calendar: work });
  }
  expect(calls.filter((call: any) => call.method === 'reception.endpoint.set_calendar_check').map((call: any) => call.args)).toEqual([
    { endpoint_id: 'created-1', check_local_calendar: false },
    { endpoint_id: 'created-1', outlook_calendar: { ...work, calendar_id: 'personal-calendar' } },
    { endpoint_id: 'created-1', outlook_calendar: null },
    { endpoint_id: 'created-1', one_booking_at_a_time: false },
  ]);
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(1);
});

test('sets and clears a pre-appointment form on an existing booking link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await goEndpoints(page, 'authoring_booking_intake=1', CONSULTATION);
  const form = endpointPage(page).getByRole('combobox', { name: 'Pre-appointment form', exact: true });
  const save = endpointPage(page).getByRole('button', { name: 'Save pre-appointment form', exact: true });
  const manage = endpointPage(page).getByText('Manage link', { exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await form.selectOption({ label: 'Service visit details' });
  await form.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(manage).toHaveCount(0);
  await expect(form).toHaveValue('customer-intake');
  await expect(form).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(manage).toBeVisible();
  await expect(form).toHaveValue('customer-intake');
  await expect(form).toBeFocused();
  await save.click();
  await expect(save).toBeEnabled();
  await expect(form).toHaveValue('customer-intake');
  await form.selectOption({ label: 'No form' });
  await save.click();
  const settings = () => page.evaluate(() => (window as any).__endpoints.calls
    .filter((call: { method: string }) => call.method === 'reception.endpoint.set_calendar_check')
    .map((call: { args: unknown }) => call.args));
  await expect.poll(settings).toEqual([
    { endpoint_id: CONSULTATION, pre_appointment_form: { form_id: 'customer-intake', expected_form_id: null } },
    { endpoint_id: CONSULTATION, pre_appointment_form: { form_id: null, expected_form_id: 'customer-intake' } },
  ]);
  await expect(save).toBeEnabled();
  await expect(form).toHaveValue('');
});

test('covers explicitly selected team bookings and gives uncovered bookings a direct link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await goEndpoints(page, 'authoring_booking_cover=1', CONSULTATION);
  const trigger = endpointPage(page).getByRole('button', { name: 'Cover a staff absence' });
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Cover a staff absence' });
  const teammate = dialog.getByRole('combobox', { name: 'Unavailable teammate' });
  await expect(teammate).toBeFocused();
  await teammate.selectOption('maya@example.test');
  await dialog.getByLabel('Absence starts').fill('2026-12-08T17:00');
  await dialog.getByLabel('Absence ends').fill('2026-12-08T18:30');
  await dialog.getByRole('button', { name: 'Review affected bookings' }).click();
  const apply = dialog.getByRole('button', { name: 'Apply coverage' });
  const close = dialog.getByRole('button', { name: 'Close' });
  await expect(apply).toBeDisabled();
  await expect(apply).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  const uncovered = dialog.getByRole('listitem').filter({ hasText: 'Studio visit' });
  await expect(uncovered.getByText('No teammate available at this time')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Covering teammate for Project kickoff' }).selectOption('alex@example.test');
  await dialog.getByRole('combobox', { name: 'Covering teammate for Plan review' }).selectOption('alex@example.test');
  const method = 'reception.booking_cover.apply';
  expect(await endpointCount(page, method)).toBe(0);
  await apply.click();

  await expect(dialog.getByText('2 appointments covered. Team notices queued.')).toBeVisible();
  await expect(dialog.getByText('Covered by Alex')).toHaveCount(2);
  await expect(uncovered.getByText('Needs attention')).toBeVisible();
  await expect(uncovered.getByRole('link', { name: 'Open booking' })).toHaveAttribute('href', '#data/booking/booking-3');
  const requests = await page.evaluate(method => (window as unknown as { __endpoints: { calls: Array<{
    method: string; args: BookingCoverApplyRequest;
  }> } }).__endpoints.calls.filter(call => call.method === method).map(call => call.args), method);
  expect(requests).toEqual([{
    endpoint_id: CONSULTATION, absent_email: 'maya@example.test', start_at: Date.parse('2026-12-08T17:00:00Z'),
    end_at: Date.parse('2026-12-08T18:30:00Z'), request_id: expect.any(String),
    transfers: [
      { booking_id: 'booking-1', revision: '1'.repeat(64), replacement_email: 'alex@example.test' },
      { booking_id: 'booking-2', revision: '2'.repeat(64), replacement_email: 'alex@example.test' },
    ],
  }]);
  await close.click();
  await expect(trigger).toBeFocused();
});

test('keeps staff coverage scope and choices visible through retry and a fresh review', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await goEndpoints(page, 'authoring_booking_cover=expanded', CONSULTATION);
  const trigger = endpointPage(page).getByRole('button', { name: 'Cover a staff absence' });
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Cover a staff absence' });
  await dialog.getByRole('combobox', { name: 'Unavailable teammate' }).selectOption('maya@example.test');
  await dialog.getByLabel('Absence starts').fill('2026-12-08T17:00');
  await dialog.getByLabel('Absence ends').fill('2026-12-08T21:00');
  await dialog.getByRole('button', { name: 'Review affected bookings' }).press('Enter');

  const summary = dialog.getByRole('complementary', { name: 'Coverage summary' });
  const first = dialog.getByRole('combobox', { name: 'Covering teammate for Project kickoff', exact: true });
  const last = dialog.getByRole('combobox', { name: 'Covering teammate for Studio handoff', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply coverage', exact: true });
  const retry = dialog.getByRole('button', { name: 'Retry coverage', exact: true });
  const review = dialog.getByRole('button', { name: 'Review again', exact: true });
  const method = 'reception.booking_cover.apply';
  const requests = () => page.evaluate(methodName => (window as unknown as { __endpoints: {
    calls: Array<{ method: string; args: BookingCoverApplyRequest }>;
  } }).__endpoints.calls.filter(call => call.method === methodName).map(call => call.args), method);
  await expect(summary).toContainText(/Maya.*UTC/u);
  await expect(summary).toContainText('0 selected · 6 left for review · 2 unavailable');
  await expect(apply).toBeDisabled();
  await first.selectOption('alex@example.test');
  await last.scrollIntoViewIfNeeded();
  await last.selectOption('alex@example.test');
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(summary).toBeInViewport({ ratio: 1 });
  await expect(summary).toContainText('2 selected · 4 left for review · 2 unavailable');
  expect(await requests()).toEqual([]);

  await holdEndpoint(page, method);
  await apply.press('Enter');
  await pending(page, method);
  await expect(dialog.getByRole('status')).toHaveText('Applying coverage…');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
  await releaseEndpoint(page, method);
  const error = dialog.getByRole('alert');
  await expect(error).toBeFocused();
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(last).toHaveValue('alex@example.test');
  await expect(first).toHaveValue('alex@example.test');
  await expect(review).toHaveCount(0);
  await expect(retry).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 390, height: 640 });
  await expect(error).toBeFocused();
  await expect(summary).toContainText('2 selected · 4 left for review · 2 unavailable');
  await expect(retry).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(desktop);
  await retry.press('Enter');
  await expect(error).toHaveText('Coverage changed. Review again.');
  await expect(last).toBeDisabled();
  await expect(retry).toHaveCount(0);
  const attempted = await requests();
  expect(attempted).toHaveLength(2);
  expect(attempted[1]).toEqual(attempted[0]);
  expect(attempted[0]).toMatchObject({
    endpoint_id: CONSULTATION, absent_email: 'maya@example.test', start_at: Date.parse('2026-12-08T17:00:00Z'),
    end_at: Date.parse('2026-12-08T21:00:00Z'), request_id: expect.any(String),
    transfers: [
      { booking_id: 'booking-1', revision: '1'.repeat(64), replacement_email: 'alex@example.test' },
      { booking_id: 'booking-8', revision: '8'.repeat(64), replacement_email: 'alex@example.test' },
    ],
  });
  await review.press('Enter');
  await expect(summary).toContainText('0 selected · 6 left for review · 2 unavailable');
  await expect(last).toHaveValue('');
  await expect(apply).toBeDisabled();
  expect(await requests()).toHaveLength(2);
  await last.selectOption('alex@example.test');
  await apply.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('1 appointment covered. Team notices queued.');
  await expect(summary).toContainText('1 covered · 5 left for review · 2 unavailable');
  expect(await requests()).toHaveLength(3);
  expect((await requests())[2]?.request_id).not.toBe(attempted[0]?.request_id);
  await dialog.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(trigger).toBeFocused();
});

test('sets up and edits team availability on a booking link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await goAuthoring(page, 'scheduling_link', '&authoring_booking_team=1');
  await fillAuthoring(page, 'scheduling_link');
  await authoringAction(page, 'submit').click();
  const detail = endpointPage(page);
  await detail.getByRole('button', { name: 'Set up booking team' }).press('Enter');
  const editor = page.getByRole('dialog', { name: 'Booking team' });
  const save = editor.getByRole('button', { name: 'Save booking team' });
  const cancel = editor.getByRole('button', { name: 'Cancel' });
  const teammate = editor.getByRole('group', { name: 'Teammate', exact: true });
  await expect(editor.getByRole('combobox', { name: 'Send host notices from' })).toHaveValue('studio-mail');
  const work = { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'work-calendar' };
  const personal = { ...work, calendar_id: 'personal-calendar' };
  const hosts = [
    { name: 'Maya', email: 'maya@example.test', calendar: work },
    { name: 'Alex', email: 'alex@example.test', calendar: personal },
  ];
  for (const [index, host] of hosts.entries()) {
    const row = teammate.nth(index);
    if (index) {
      await editor.getByRole('button', { name: 'Add teammate' }).click();
      await expect(row.getByRole('textbox', { name: 'Name' })).toBeFocused();
    }
    await row.getByRole('textbox', { name: 'Name' }).fill(host.name);
    await row.getByRole('textbox', { name: 'Email' }).fill(host.email);
    await row.getByRole('combobox', { name: 'Outlook calendar' }).selectOption(JSON.stringify(host.calendar));
  }
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(detail.getByText('Booking team · Maya, Alex')).toBeVisible();
  const edit = detail.getByRole('button', { name: 'Edit booking team' });
  await expect(edit).toBeFocused();
  await expect(detail.getByRole('button', { name: 'Enable one booking at a time' })).toHaveCount(0);
  await edit.press('Enter');
  await expect(teammate.nth(1).getByRole('combobox', { name: 'Outlook calendar' })).toHaveValue(JSON.stringify(personal));
  await editor.getByRole('button', { name: 'Turn off team bookings' }).click();
  await expect(editor).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Set up booking team' })).toBeFocused();
  const requests = await page.evaluate(() => (window as unknown as { __endpoints: { calls: Array<{
    method: string; args: ReceptionEndpointSetCalendarCheckInput;
  }> } }).__endpoints.calls.filter(call => call.method === 'reception.endpoint.set_calendar_check').map(call => call.args));
  const team = { hosts, sender_mail_instance: 'studio-mail' };
  expect(requests).toEqual([
    { endpoint_id: 'created-1', team: { expected: null, value: team } },
    { endpoint_id: 'created-1', team: { expected: team, value: null } },
  ]);
});

test('selects and clears a shared closure calendar from a booking link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await goAuthoring(page, 'scheduling_link', '&authoring_booking_closures=1');
  await fillAuthoring(page, 'scheduling_link');
  await authoringAction(page, 'submit').click();
  const open = endpointPage(page).getByRole('button', { name: 'Special hours', exact: true });
  const editor = page.getByRole('dialog', { name: 'Special hours' });
  const picker = editor.getByRole('combobox', { name: 'Closure calendar', exact: true });
  const save = editor.getByRole('button', { name: 'Save special hours' });
  const id = 'e05bce13-0e39-4c79-a6f3-4012248583cc';
  await open.press('Enter');
  await picker.selectOption({ label: 'Office holidays' });
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(picker).toHaveValue(id);
  await picker.selectOption({ label: 'None' });
  await save.click();
  await expect(editor).toHaveCount(0);
  await open.press('Enter');
  await expect(picker).toHaveValue('');
  await editor.getByRole('button', { name: 'Cancel' }).click();

  const calls = await page.evaluate(() => (window as any).__endpoints.calls
    .filter((call: { method: string }) => call.method === 'reception.endpoint.set_calendar_check'));
  expect(calls.map((call: { args: unknown }) => call.args)).toEqual([
    { endpoint_id: 'created-1', closure_calendar: { calendar: { calendar_id: id, revision: 3 }, expected_calendar_id: null } },
    { endpoint_id: 'created-1', closure_calendar: { calendar: null, expected_calendar_id: id } },
  ]);
});

test('Special hours edits dates on a saved booking link and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await readyForm(page);
  await authoringField(page, 'available_window_definition.tz').fill('America/New_York');
  await authoringAction(page, 'submit').click();
  const open = endpointPage(page).getByRole('button', { name: 'Special hours', exact: true });
  await open.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Special hours' });
  await expect(editor.getByText('Dates and times use America/New_York.', { exact: false })).toBeVisible();
  const add = editor.getByRole('button', { name: 'Add date' });
  const rows = editor.locator('fieldset');
  await add.click();
  await expect(rows.nth(0).getByLabel('Date')).toBeFocused();
  await rows.nth(0).getByLabel('Date').fill('2026-12-07');
  await expect(rows.nth(0).getByLabel('Availability')).toHaveValue('closed');
  await add.click();
  await rows.nth(1).getByLabel('Date').fill('2026-12-10');
  await rows.nth(1).getByLabel('Availability').selectOption('hours');
  await rows.nth(1).getByLabel('Start', { exact: true }).fill('16:00');
  await rows.nth(1).getByLabel('End', { exact: true }).fill('20:30');
  await editor.getByRole('button', { name: 'Save special hours' }).click();
  await expect(editor).toHaveCount(0);
  await expect(open).toBeFocused();

  const calls = await page.evaluate(() => (window as any).__endpoints.calls);
  expect(calls.find((call: any) => call.method === 'reception.endpoint.set_calendar_check')?.args).toEqual({
    endpoint_id: 'created-1', special_hours: {
      expected_dates: [],
      dates: [{ date: '2026-12-07', hours: null }, {
        date: '2026-12-10', hours: { start_minute: 16 * 60, end_minute: 20 * 60 + 30 },
      }],
    },
  });
  await open.press('Enter');
  await expect(rows.nth(0).getByLabel('Date')).toHaveValue('2026-12-07');
  await expect(rows.nth(1).getByLabel('End', { exact: true })).toHaveValue('20:30');
  await rows.nth(0).getByRole('button', { name: 'Remove date' }).click();
  await editor.getByRole('button', { name: 'Save special hours' }).click();
  await expect(editor).toHaveCount(0);
  await open.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0).getByLabel('Date')).toHaveValue('2026-12-10');
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(open).toBeFocused();
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(1);
});

test('a booking link offers the selected time and opens a private email draft for review', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await readyForm(page);
  const start = Date.parse('2026-12-08T22:00:00Z');
  const end = start + 30 * 60_000;
  const claim = 'https://fixture.example.test/reception/booking-offer/private-example';
  const sendInputs = 'booking-offer-mail';
  await page.evaluate(({ start, end, claim, sendInputs }) => {
    const win = window as Window & { __receptionFixture?: (method: string, args: unknown) =>
      Promise<{ result?: unknown; error?: unknown } | undefined> };
    const original = win.__receptionFixture!;
    let enabled = false;
    let offer: BookingWaitlistOffer | undefined;
    let failNextRead = false;
    let draft: MailDraft | undefined;
    const sends: unknown[] = [];
    const dates = { first_date: '2026-12-07', last_date: '2026-12-12' };
    const waiter = { id: 'first', email: 'first@example.test', ...dates, duration_minutes: 30 };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async () => { throw new Error('Clipboard unavailable in this fixture'); },
    } });
    win.__receptionFixture = async (method, args) => {
      const response = await original(method, args);
      if (response?.error) return response;
      if (method === 'reception.endpoints.list') {
        return { result: { ...(response?.result as object), booking_waitlist_supported: true } };
      }
      if (method === 'reception.booking_waitlist.set_enabled') {
        enabled = (args as { enabled: boolean }).enabled;
        return { result: { ok: true } };
      }
      if (method === 'reception.booking_waitlist.get') {
        if (failNextRead) {
          failNextRead = false;
          return { error: { code: 'unavailable', message: 'The waitlist refresh was interrupted.' } };
        }
        const date = (args as { date?: string }).date ?? dates.first_date;
        return { result: {
          enabled, active: true, draft_email_available: true, timezone: 'America/Los_Angeles', ...dates, date,
          waiting: enabled && !offer ? [waiter] : [], offers: offer ? [offer] : [],
          slots: enabled && !offer && date === '2026-12-08' ? [{
            start_at: start, end_at: end, duration_minutes: 30, display_label: 'Tue, Dec 8 · 2:00 PM–2:30 PM', waitlist_id: waiter.id,
          }] : [],
        } satisfies BookingWaitlistView };
      }
      if (method === 'reception.booking_waitlist.offer') {
        failNextRead = true;
        offer = { email: waiter.email, waitlist_id: waiter.id, start_at: start, end_at: end, expires_at: start - 60_000, claim_url: claim };
        return { result: offer };
      }
      if (method === 'collection.mail.list') return { result: { instances: [
        { slug: 'archive', adapter_type: 'imap', account_email: 'archive@example.test', send_capable: false },
        { slug: 'work', adapter_type: 'imap', account_email: 'owner@example.test', send_capable: true },
      ] } };
      if (method === 'reception.booking_waitlist.draft_email' && offer) {
        const input = args as { sender_mail_instance: string };
        return { result: { idempotency_key: 'offer-draft', content: {
          sender_mail_instance: input.sender_mail_instance, to: [offer.email], subject: 'An appointment is available',
          body: 'Appointment · 2:00 PM (America/Los_Angeles)\nClaim by 1:59 PM (America/Los_Angeles)\n\n' + offer.claim_url,
          body_format: 'text', reconciliation_id: 'bwo_fixture',
        } } };
      }
      if (method === 'mail.drafts.create') {
        draft = { draft_id: 'mad_cccccccc-cccc-cccc-cccc-cccccccccccc', incarnation: 'offer-draft', revision: 1,
          origin_contract_id: null, created_at: start, updated_at: start, content: (args as MailDraftCreateRequest).content };
        return { result: draft };
      }
      if (method === 'mail.drafts.get' && draft) return { result: draft };
      if (method === 'execute' && (args as { config?: { reconciliation_id?: string } }).config?.reconciliation_id === 'bwo_fixture') {
        sends.push(args);
        window.sessionStorage.setItem(sendInputs, JSON.stringify(sends));
        return { error: { code: 'booking_offer_email_refused', message: 'This appointment offer is no longer available.' } };
      }
      return response;
    };
  }, { start, end, claim, sendInputs });
  await authoringAction(page, 'submit').click();
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('created-1');
  const trigger = endpointPage(page).getByRole('button', { name: 'Waitlist', exact: true });
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Appointment waitlist' });
  await dialog.getByRole('button', { name: 'Enable waitlist', exact: true }).click();
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('2026-12-07');
  await dialog.getByLabel('Date', { exact: true }).fill('2026-12-08');
  const times = dialog.getByLabel('Time to offer');
  await times.selectOption({ label: 'Tue, Dec 8 · 2:00 PM–2:30 PM · 30 min' });
  await expect(dialog.getByText('First eligible visitor first@example.test')).toBeVisible();
  const hold = dialog.getByRole('button', { name: 'Hold time and create link' });
  await expect(hold).toBeInViewport();
  await hold.click();
  await expect(dialog.getByRole('status')).toHaveText('Time held for first@example.test.');
  await expect(dialog.getByRole('alert')).toContainText('The waitlist refresh was interrupted.');
  const copy = dialog.getByRole('button', { name: 'Copy claim link for first@example.test', exact: true });
  await expect(copy).toBeFocused();
  await copy.click();
  const link = dialog.getByRole('textbox', { name: 'Claim link for first@example.test' });
  await expect(link).toHaveValue(claim);
  await expect(link).toBeFocused();
  expect(await link.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe(claim.length);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('button', { name: 'Draft offer email for first@example.test', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const composer = page.getByRole('dialog', { name: 'New mail', exact: true });
  await expect(composer.getByLabel('Subject')).toHaveValue('An appointment is available');
  const body = composer.locator('[data-form-field="body"]');
  await expect(body).toHaveValue(new RegExp('Claim by.*America/Los_Angeles'));
  expect(await body.inputValue()).toContain(claim);
  const sends = () => page.evaluate(key => JSON.parse(window.sessionStorage.getItem(key) ?? '[]') as unknown[], sendInputs);
  expect(await sends()).toHaveLength(0);
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(composer.getByRole('alert')).toContainText('This appointment offer is no longer available.');
  expect(await sends()).toMatchObject([{ config: {
    reconciliation_id: 'bwo_fixture', sender_mail_instance: 'work', to: ['first@example.test'],
  } }]);
  const calls: Array<{ method: string; args: unknown }> = await page.evaluate(() => (window as any).__endpoints.calls);
  expect(calls.filter(call => call.method === 'reception.booking_waitlist.offer').map(call => call.args)).toEqual([
    { endpoint_id: 'created-1', waitlist_id: 'first', start_at: start, duration_minutes: 30 },
  ]);
});

test('reviews an updated waitlist slot before another hold and focuses the exact confirmed link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await readyForm(page);
  const start = Date.parse('2026-12-08T22:00:00Z');
  const claim = 'https://fixture.example.test/reception/booking-offer/reviewed-visitor';
  await page.evaluate(({ start, claim }) => {
    const win = window as Window & { __receptionFixture?: (method: string, args: unknown) =>
      Promise<{ result?: unknown; error?: unknown } | undefined> };
    const original = win.__receptionFixture!;
    const dates = { first_date: '2026-12-08', last_date: '2026-12-15' };
    const waiting = Array.from({ length: 12 }, (_, index) => ({
      id: `waiting-${index + 1}`, email: `waiting-${index + 1}@example.test`, ...dates, duration_minutes: 30,
    }));
    const offers: BookingWaitlistOffer[] = Array.from({ length: 8 }, (_, index) => {
      const held = start + (index + 1) * 86_400_000;
      return { waitlist_id: `older-${index + 1}`, email: `older-${index + 1}@example.test`, start_at: held,
        end_at: held + 1_800_000, expires_at: start - 60_000, claim_url: `https://fixture.example.test/offer/${index + 1}` };
    });
    const originalVisitor = waiting[0]!;
    const otherVisitor = waiting[1]!;
    const nextVisitor = waiting[2]!;
    const slot = { waitlist_id: originalVisitor.id, start_at: start, end_at: start + 1_800_000,
      duration_minutes: 30, display_label: 'Tue, Dec 8 · 2:00 PM–2:30 PM' };
    const other = { ...slot, waitlist_id: otherVisitor.id, start_at: start + 3_600_000, end_at: start + 5_400_000,
      display_label: 'Tue, Dec 8 · 3:00 PM–3:30 PM' };
    let listReads = 0;
    let rejected = false;
    let failRefresh = false;
    let held: BookingWaitlistOffer | undefined;
    win.__receptionFixture = async (method, args) => {
      const response = await original(method, args);
      if (response?.error) return response;
      if (method === 'reception.endpoints.list') return { result: { ...(response?.result as object), booking_waitlist_supported: true } };
      if (method === 'reception.booking_waitlist.get') {
        if (failRefresh) {
          failRefresh = false;
          return { error: { code: 'unavailable', message: 'Availability refresh was interrupted.' } };
        }
        listReads++;
        const nextSlot = { ...slot, waitlist_id: nextVisitor.id };
        const slots = held ? [other] : listReads === 1 ? [slot, other] : [other, rejected ? nextSlot : slot];
        return { result: { enabled: true, active: true, timezone: 'America/Los_Angeles', ...dates,
          date: dates.first_date, waiting: waiting.filter(row => row.id !== held?.waitlist_id),
          offers: held ? [...offers, held] : offers, slots,
        } satisfies BookingWaitlistView };
      }
      if (method === 'reception.booking_waitlist.offer') {
        if (!rejected) {
          rejected = true;
          failRefresh = true;
          return { error: { code: 'resource_changed', message: 'This booking link or slot changed. Refresh the waitlist and try again.' } };
        }
        held = { waitlist_id: nextVisitor.id, email: nextVisitor.email, start_at: start, end_at: slot.end_at,
          expires_at: start - 60_000, claim_url: claim };
        return { result: held };
      }
      return response;
    };
  }, { start, claim });
  await authoringAction(page, 'submit').click();
  const trigger = endpointPage(page).getByRole('button', { name: 'Waitlist', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Appointment waitlist', exact: true });
  const date = dialog.getByLabel('Date', { exact: true });
  const times = dialog.getByRole('combobox', { name: 'Time to offer', exact: true });
  const hold = dialog.getByRole('button', { name: 'Hold time and create link', exact: true });
  const refresh = dialog.getByRole('button', { name: 'Refresh', exact: true });
  const refreshAvailability = dialog.getByRole('button', { name: 'Refresh availability', exact: true });
  const alert = dialog.getByRole('alert');
  const option = 'Tue, Dec 8 · 2:00 PM–2:30 PM · 30 min';
  await expect(date).toBeInViewport({ ratio: 1 });
  await expect(times).toBeInViewport({ ratio: 1 });
  await times.selectOption({ label: option });
  await expect(dialog.getByText('First eligible visitor waiting-1@example.test', { exact: true })).toBeInViewport({ ratio: 1 });
  await refresh.click();
  await expect(times.locator('option').nth(1)).toContainText('3:00 PM');
  await expect(times.locator('option:checked')).toHaveText(option);
  await dialog.getByRole('button', { name: 'Copy claim link for older-8@example.test', exact: true }).scrollIntoViewIfNeeded();
  await expect(hold).toBeInViewport({ ratio: 1 });
  await hold.click();
  await expect(alert).toContainText('slot changed');
  await expect(alert).toBeFocused();
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(hold).toHaveCount(0);
  await refreshAvailability.press('Enter');
  await expect(alert).toContainText('Availability refresh was interrupted.');
  await expect(alert).toBeFocused();
  await expect(hold).toHaveCount(0);
  expect(await endpointCount(page, 'reception.booking_waitlist.offer')).toBe(1);

  await refreshAvailability.press('Enter');
  await expect(times).toBeFocused();
  await expect(times).toHaveValue('');
  await expect(hold).toBeDisabled();
  await times.selectOption({ label: option });
  await expect(dialog.getByText('First eligible visitor waiting-3@example.test', { exact: true })).toBeInViewport({ ratio: 1 });
  await hold.press('Enter');
  const confirmed = dialog.getByRole('button', { name: 'Copy claim link for waiting-3@example.test', exact: true });
  await expect(dialog.getByRole('status')).toHaveText('Time held for waiting-3@example.test.');
  await expect(confirmed).toBeFocused();
  await expect(confirmed).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('list', { name: 'Held times' }).getByRole('listitem')).toHaveCount(9);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(trigger).toBeFocused();
  const calls: Array<{ method: string; args: unknown }> = await page.evaluate(() => (window as any).__endpoints.calls);
  expect(calls.filter(call => call.method === 'reception.booking_waitlist.offer').map(call => call.args)).toEqual([
    { endpoint_id: 'created-1', waitlist_id: 'waiting-1', start_at: start, duration_minutes: 30 },
    { endpoint_id: 'created-1', waitlist_id: 'waiting-3', start_at: start, duration_minutes: 30 },
  ]);
});

test('the page editor saves its existing profile and links without a preview or endpoint create', async ({ page }) => {
  await goAuthoring(page, 'reception_page', '', true); await expect(authoringField(page, 'display_name')).toHaveValue('Morgan Studio');
  await authoringField(page, 'tagline').fill('Planning for thoughtful projects'); await authoringAction(page, 'submit').click();
  await expect(authoringRoot(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__authoring.saves[0])).toMatchObject({ display_overrides: { display_name: 'Morgan Studio', tagline: 'Planning for thoughtful projects', tz_label: 'Pacific Time' },
    custom_links: [{ label: 'Portfolio', url: 'https://example.test/portfolio' }], link_buttons: [{ label: 'Project guide', url: 'https://example.test/project', description: 'How we work together' }] });
  expect(await endpointCount(page, 'reception.endpoint.preview_draft')).toBe(0); expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

test('validation is announced and editing its first invalid field retains focus and selection', async ({ page }) => {
  await goAuthoring(page); await authoringAction(page, 'submit').click();
  const alert = authoringRoot(page).getByRole('alert'); await expect(alert).toBeFocused();
  const name = authoringField(page, 'display_name'); await name.fill('Customer project'); await expect(name).toBeFocused();
  await name.evaluate(n => (n as HTMLInputElement).setSelectionRange(2, 8, 'backward'));
  await page.keyboard.insertText('studio'); await expect(name).toHaveValue('Custudio project');
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

test('Preview shows the sandboxed visitor result and returns to its source control', async ({ page }) => {
  await readyForm(page); await authoringAction(page, 'preview').click();
  const preview = authoringRoot(page).getByRole('region', { name: 'Visitor preview', exact: true }); await expect(preview).toBeFocused();
  await expect(preview.locator('iframe')).toHaveAttribute('sandbox', ''); await expect(preview).toContainText('Stripped at the boundary');
  await authoringAction(page, 'close-preview').click(); await expect(preview).toHaveCount(0); await expect(authoringAction(page, 'preview')).toBeFocused();
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

test('authors questions and destinations by request type and creates the form', async ({ page }) => {
  const db = new Database(':memory:');
  const target = resolve(`node_modules/.cache/reception-intake-preview-${crypto.randomUUID()}.mjs`);
  try {
    await mkdir(dirname(target), { recursive: true });
    await build({
      entryPoints: [fileURLToPath(new URL('../../../backend/server/src/reception-rpc-handler.ts', import.meta.url))],
      outfile: target, bundle: true, platform: 'node', format: 'esm', packages: 'external',
      resolveExtensions: ['.ts', '.js', '.json'], logLevel: 'silent',
    });
    const { handleReceptionEndpointPreviewDraft } = await import(pathToFileURL(target).href) as
      typeof import('../../../backend/server/src/reception-rpc-handler.js');
    ensureReceptionSchema(db);
    const store = createPublicEndpointRegistryStore(db);
    const previews = createPreviewHashStore();
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
    const requests: ReceptionEndpointPreviewInput[] = [];
    await page.exposeFunction('__intakePreviewRpc', async (args: ReceptionEndpointPreviewInput) => {
      requests.push(args);
      try {
        return { result: await handleReceptionEndpointPreviewDraft({
          getStore: () => store, getPreviewStore: () => previews, getPepper: () => Buffer.alloc(32, 5),
          getShareBaseUrl: () => 'http://127.0.0.1', auditLog, broadcast: () => {},
          now: () => 1_700_000_000_000,
        }, args, { instance_id: 'paired-owner' }) };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'rpc_error', message: String(error) } };
      }
    });
    await readyForm(page, 'intake_form');
    await page.evaluate(() => {
      const view = window as unknown as {
        __intakePreviewRpc(args: unknown): Promise<unknown>;
        __connectionsFixture?: (method: string, args: unknown) => Promise<unknown> | undefined;
        __restoreIntakePreview?: () => void;
      };
      const prior = view.__connectionsFixture;
      view.__restoreIntakePreview = () => {
        if (prior) view.__connectionsFixture = prior;
        else delete view.__connectionsFixture;
        delete view.__restoreIntakePreview;
      };
      view.__connectionsFixture = (method, args) => method === 'reception.endpoint.preview_draft'
        ? view.__intakePreviewRpc(args) : prior?.(method, args);
    });
    const root = authoringRoot(page);
    const cell = (index: number, field: string) => root.locator(
      `[data-repeater-key="form_definition.fields"][data-row-index="${index}"][data-row-field="${field}"]`,
    );
    const addField = root.getByRole('button', { name: 'Add question', exact: true });
    await cell(0, 'name').fill('request_type');
    await cell(0, 'label').fill('Request type');
    await cell(0, 'type').selectOption('enum');
    await cell(0, 'values').pressSequentially('Device issue, Account access');
    await authoringField(page, 'form_definition.request_type_field').selectOption('request_type');
    await addField.click();
    await cell(1, 'name').fill('serial_number');
    await cell(1, 'label').fill('Serial number');
    await cell(1, 'required').check();
    await cell(1, 'show_for_request_type').selectOption('Device issue');
    await addField.click();
    await cell(2, 'name').fill('account_name');
    await cell(2, 'label').fill('Account name');
    await cell(2, 'show_for_request_type').selectOption('Account access');
    const destinations = root.getByRole('group', { name: 'Destinations by request type' });
    const issue = destinations.getByRole('combobox', { name: 'Device issue', exact: true });
    await issue.focus();
    await issue.selectOption('task');
    await expect(issue).toBeFocused();
    await expect(destinations.getByRole('combobox', { name: 'Account access' })).toHaveValue('');
    await cell(1, 'name').fill('device_serial');
    await authoringAction(page, 'preview').click();
    const preview = root.getByRole('region', { name: 'Visitor preview' });
    const iframe = preview.frameLocator('iframe');
    await expect(iframe.getByRole('button', { name: 'Continue' })).toBeVisible();
    await expect(iframe.getByLabel(/Serial number/)).toHaveCount(0);
    const type = preview.getByRole('combobox', { name: 'Preview request type' });
    await type.selectOption('Device issue');
    await expect(iframe.getByLabel(/Serial number/)).toBeVisible();
    await expect(iframe.getByLabel('Account name')).toHaveCount(0);
    await type.selectOption('Account access');
    await expect(iframe.getByLabel('Account name')).toBeVisible();
    await expect(iframe.getByLabel(/Serial number/)).toHaveCount(0);
    expect(requests.map(args => args.intake_request_type)).toEqual([undefined, 'Device issue', 'Account access']);
    expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
    await authoringAction(page, 'close-preview').click();
    // The create fixture checks the preview hash issued by its own preview RPC.
    await page.evaluate(() => (window as unknown as { __restoreIntakePreview: () => void }).__restoreIntakePreview());
    await authoringAction(page, 'submit').click();
    await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('created-1');
    const create = await page.evaluate(() => (window as any).__endpoints.calls
      .find((call: { method: string }) => call.method === 'reception.endpoint.create').args) as ReceptionEndpointCreateInput;
    expect(create.metadata?.submission_processing_rule).toEqual({
      target_kind: 'form_response',
      request_type_targets: [{ request_type: 'Device issue', target_kind: 'task' }],
      fields_to_include_in_target: ['request_type', 'device_serial'],
      fields_to_attach_as_metadata: [],
    });
    expect(create.metadata).toEqual(requests[0]!.metadata);
  } finally {
    db.close();
    await rm(target, { force: true });
  }
});

test('editing after a preview retires the old result', async ({ page }) => {
  await readyForm(page); await authoringAction(page, 'preview').click();
  await expect(authoringRoot(page).getByRole('region', { name: 'Visitor preview', exact: true })).toBeVisible();
  await authoringField(page, 'display_name').fill('Updated project');
  await expect(authoringRoot(page).getByRole('region', { name: 'Visitor preview', exact: true })).toHaveCount(0);
  await expect(authoringField(page, 'display_name')).toBeFocused(); expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

test('a delayed preview preserves later Account focus', async ({ page }) => {
  await readyForm(page); await holdEndpoint(page, 'reception.endpoint.preview_draft'); await authoringAction(page, 'preview').click();
  await pending(page, 'reception.endpoint.preview_draft'); const close = await accountFocus(page); await releaseEndpoint(page, 'reception.endpoint.preview_draft');
  await expect(authoringRoot(page).getByRole('region', { name: 'Visitor preview', exact: true })).toBeVisible(); await expect(close).toBeFocused();
});

for (const phase of ['preview_draft', 'create'] as const) test(`a rejected ${phase} stays on the draft with a working retry`, async ({ page }) => {
  await readyForm(page); await failEndpoint(page, 'reception.endpoint.' + phase);
  await authoringAction(page, phase === 'preview_draft' ? 'preview' : 'submit').click();
  await expect(authoringRoot(page).getByRole('alert')).toBeVisible(); await expect(authoringField(page, 'display_name')).toHaveValue('Customer project');
  await failEndpoint(page); await authoringAction(page, phase === 'preview_draft' ? 'preview' : 'submit').click();
  if (phase === 'preview_draft') await expect(authoringRoot(page).getByRole('region', { name: 'Visitor preview', exact: true })).toBeVisible();
  else await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('Customer project');
});

test('creating stays single-flight while its preview is pending', async ({ page }) => {
  await readyForm(page); await holdEndpoint(page, 'reception.endpoint.preview_draft'); await authoringAction(page, 'submit').click();
  await pending(page, 'reception.endpoint.preview_draft'); await expect(authoringAction(page, 'submit')).toBeDisabled(); await expect(authoringField(page, 'display_name')).toBeDisabled();
  const rect = await authoringAction(page, 'submit').boundingBox(); await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
  expect(await endpointCount(page, 'reception.endpoint.preview_draft')).toBe(1); await releaseEndpoint(page, 'reception.endpoint.preview_draft');
  await expect(endpointPage(page).locator('.reception-detail-title')).toHaveText('Customer project'); expect(await endpointCount(page, 'reception.endpoint.create')).toBe(1);
});

test('leaving during the create preview prevents a later create and does not reopen the visitor view', async ({ page }) => {
  await readyForm(page); await holdEndpoint(page, 'reception.endpoint.preview_draft'); await authoringAction(page, 'submit').click(); await pending(page, 'reception.endpoint.preview_draft');
  page.once('dialog', dialog => dialog.accept()); await page.getByRole('link', { name: 'Records', exact: true }).click(); await expect(authoringRoot(page)).toHaveCount(0);
  await releaseEndpoint(page, 'reception.endpoint.preview_draft'); await expect.poll(() => page.evaluate(() => (window as any).__endpoints.pending('reception.endpoint.preview_draft'))).toBe(0);
  await page.getByRole('link', { name: 'Manage', exact: true }).click(); await expect(endpointPage(page).locator('.reception-sections')).toBeVisible();
  expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

for (const operation of ['create', 'page.upsert'] as const) test(`pending ${operation} stays owned after departure`, async ({ page }) => {
  const method = operation === 'create' ? 'reception.endpoint.create' : 'reception.page.upsert';
  if (operation === 'create') await readyForm(page); else { await goAuthoring(page, 'reception_page', '', true); await expect(authoringField(page, 'display_name')).toHaveValue('Morgan Studio'); await authoringField(page, 'tagline').fill('Updated planning service'); }
  await holdEndpoint(page, method); await authoringAction(page, 'submit').click(); await pending(page, method);
  page.once('dialog', dialog => dialog.accept()); await page.getByRole('link', { name: 'Records', exact: true }).click(); await expect(authoringRoot(page)).toHaveCount(0);
  await page.locator('[data-recued-account-menu-trigger]').click(); const menu = page.locator('[data-recued-account-menu-popover]'); const office = menu.locator('[data-recued-server-switcher-item]').filter({ hasText: 'Office server' }); await office.click();
  const review = menu.locator('[data-recued-server-switcher-switch-confirm]'); await expect(review).toContainText('Work is still finishing on');
  await releaseEndpoint(page, method); await review.locator('[data-recued-server-switcher-switch-cancel]').click(); await office.click(); await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch server');
  await review.locator('[data-recued-server-switcher-switch-cancel]').click(); await page.locator('[data-recued-account-menu-close]').click();
  if (operation === 'create') { await page.getByRole('link', { name: 'Manage', exact: true }).click(); await endpointPage(page).locator('.reception-row[data-endpoint-id="created-1"] [data-action="reception-open-detail"]').click(); await expect(endpointPage(page).locator('.reception-share-snippet').first()).toContainText('created-once'); }
  expect(await endpointCount(page, method)).toBe(1);
});

test('the page editor can retry a failed initial read without exposing an overwrite form', async ({ page }) => {
  await goAuthoring(page, 'reception_page', 'endpoints_fail=reception.page.get', true); await expect(authoringRoot(page).getByRole('alert')).toBeVisible(); await expect(authoringField(page, 'display_name')).toHaveCount(0);
  await failEndpoint(page); await authoringRoot(page).getByRole('button', { name: 'Retry page settings', exact: true }).click(); await expect(authoringField(page, 'display_name')).toHaveValue('Morgan Studio');
  expect(await endpointCount(page, 'reception.page.upsert')).toBe(0);
});

test('unsaved form edits retain their draft when leaving is declined', async ({ page }) => {
  await readyForm(page);
  await Promise.all([page.waitForEvent('dialog').then(dialog => dialog.dismiss()), page.getByRole('link', { name: 'Records', exact: true }).click()]);
  await expect(page).toHaveURL(/#reception\/endpoints\/new\/scheduling_link$/); await expect(authoringField(page, 'display_name')).toHaveValue('Customer project');
  await Promise.all([page.waitForEvent('dialog').then(dialog => dialog.accept()), page.getByRole('link', { name: 'Records', exact: true }).click()]);
  await expect(authoringRoot(page)).toHaveCount(0); expect(await endpointCount(page, 'reception.endpoint.create')).toBe(0);
});

test('choosing a response action reveals its required options immediately', async ({ page }) => {
  await readyForm(page, 'approval_link'); await authoringField(page, 'action_kind').focus(); await authoringField(page, 'action_kind').selectOption('pick_time'); await expect(authoringRoot(page).getByRole('button', { name: 'Add option', exact: true })).toBeVisible();
  await expect(authoringField(page, 'action_kind')).toBeFocused(); await authoringRoot(page).getByRole('button', { name: 'Add option', exact: true }).click(); await expect(authoringRoot(page).locator('[data-repeater-key="options"][data-row-field="id"]')).toBeFocused();
});

test('approval suggestions preserve the active target selection', async ({ page }) => {
  await readyForm(page, 'approval_link'); await holdEndpoint(page, 'reception.approval.targets'); await authoringField(page, 'on_action.on_approve_action').selectOption('mark_resolved'); await pending(page, 'reception.approval.targets');
  const target = authoringField(page, 'on_action.target_id'); await target.fill('task-project'); await target.evaluate(n => (n as HTMLInputElement).setSelectionRange(2, 6, 'backward'));
  await releaseEndpoint(page, 'reception.approval.targets'); await expect(target).toBeFocused(); await expect(authoringRoot(page).locator('datalist option[value="task-project"]')).toHaveCount(1);
  expect(await target.evaluate(n => ({ start: (n as HTMLInputElement).selectionStart, end: (n as HTMLInputElement).selectionEnd, direction: (n as HTMLInputElement).selectionDirection }))).toEqual({ start: 2, end: 6, direction: 'backward' });
});

test('the delayed page read does not take focus back from Account', async ({ page }) => {
  await goAuthoring(page, 'reception_page', 'endpoints_hold=reception.page.get', true); await pending(page, 'reception.page.get');
  const close = await accountFocus(page); await releaseEndpoint(page, 'reception.page.get'); await expect(authoringField(page, 'display_name')).toHaveValue('Morgan Studio'); await expect(close).toBeFocused();
});

test('a failed page save keeps its edited profile for an explicit retry', async ({ page }) => {
  await goAuthoring(page, 'reception_page', '', true); await authoringField(page, 'tagline').fill('A planning service for small studios'); await failEndpoint(page, 'reception.page.upsert'); await authoringAction(page, 'submit').click();
  await expect(authoringRoot(page).getByRole('alert')).toBeVisible(); await expect(authoringField(page, 'tagline')).toHaveValue('A planning service for small studios'); await failEndpoint(page); await authoringAction(page, 'submit').click(); await expect(authoringRoot(page)).toHaveCount(0);
  expect(await endpointCount(page, 'reception.page.upsert')).toBe(2);
});

test('failed approval suggestions can be retried without losing the entered target', async ({ page }) => {
  await readyForm(page, 'approval_link'); await failEndpoint(page, 'reception.approval.targets'); await authoringField(page, 'on_action.on_approve_action').selectOption('mark_resolved');
  await expect(authoringRoot(page).getByRole('button', { name: 'Retry linked work', exact: true })).toBeVisible(); await authoringField(page, 'on_action.target_id').fill('task-project');
  await failEndpoint(page); await authoringRoot(page).getByRole('button', { name: 'Retry linked work', exact: true }).click(); await expect(authoringRoot(page).locator('datalist option[value="task-project"]')).toHaveCount(1); await expect(authoringField(page, 'on_action.target_id')).toHaveValue('task-project');
});

test('a phone can correct missing hours and create an evening window ending at midnight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await goAuthoring(page);
  await authoringField(page, 'display_name').fill('Night desk');
  await authoringField(page, 'available_window_definition.tz').fill('America/Los_Angeles');
  const root = authoringRoot(page), create = authoringAction(page, 'submit');
  await create.click();
  await root.getByRole('alert').getByRole('button', { name: /time window/ }).click();
  const add = root.getByRole('button', { name: 'Add time window' });
  await expect(add).toBeFocused();
  await add.click();
  await expect(root.getByRole('alert')).toHaveCount(0);
  await expect(create).toBeEnabled();
  await root.getByLabel('Start time', { exact: true }).fill('19:45');
  await root.getByLabel('End time', { exact: true }).fill('00:00');
  await authoringAction(page, 'preview').click();
  await expect(root.getByRole('region', { name: 'Visitor preview' })).toBeFocused();
  await authoringAction(page, 'close-preview').click();
  await expect(root.getByLabel('Start time', { exact: true })).toBeInViewport();
  await create.click();
  await expect(root).toHaveCount(0);
  const config = await page.evaluate(() => (window as any).__authoring.created[0].metadata);
  expect(config.available_window_definition.explicit_windows).toEqual([{ day_of_week: 1, start_minute: 1185, end_minute: 1440 }]);
});

test('question errors focus the affected row and removing a question retires its visitor preview', async ({ page }) => {
  await readyForm(page, 'intake_form');
  const root = authoringRoot(page);
  const add = root.getByRole('button', { name: 'Add question' });
  const remove = root.getByRole('button', { name: 'Remove question 2' });
  const create = authoringAction(page, 'submit');
  await add.click();
  await create.click();
  await root.getByRole('alert').getByRole('button', { name: /Question 2/ }).click();
  const second = root.locator('[data-row-index="1"][data-row-field="name"]');
  await expect(second).toBeFocused();
  await remove.click();
  await expect(create).toBeEnabled();
  await expect(root.getByRole('alert')).toHaveCount(0);
  await add.click();
  await second.fill('delivery_date');
  await root.locator('[data-row-index="1"][data-row-field="label"]').fill('Delivery date');
  const preview = root.getByRole('region', { name: 'Visitor preview' });
  await authoringAction(page, 'preview').click();
  await expect(preview).toBeVisible();
  await remove.click();
  await expect(preview).toHaveCount(0);
  await expect(add).toBeFocused();
  await create.click();
  await expect(root).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__authoring.created[0].metadata.form_definition.fields))
    .toEqual([expect.objectContaining({ name: 'project_name' })]);
});

test('an unannounced newer page save preserves the tagline draft and requires a reviewed retry', async ({ page }) => {
  await goAuthoring(page, 'reception_page', '', true);
  const field = (key: string) => authoringField(page, key);
  await expect(field('display_name')).toHaveValue('Morgan Studio');
  await field('tagline').fill('Bring your plans');
  await page.evaluate(() => {
    const saved = (window as any).__authoring.page;
    saved.display_overrides.display_name = 'Studio North';
    saved.link_buttons[0].url = 'https://example.test/north';
  });
  await authoringAction(page, 'submit').click();
  const changes = authoringRoot(page).getByRole('alert');
  await expect(changes).toContainText('https://example.test/north');
  await expect(changes).toContainText('Studio North');
  await expect(field('tagline')).toHaveValue('Bring your plans');
  await expect(authoringAction(page, 'submit')).toBeDisabled();
  await changes.getByRole('button', { name: 'Update draft' }).click();
  await expect(field('display_name')).toHaveValue('Studio North');
  expect(await page.evaluate(() => (window as any).__authoring.saves)).toEqual([]);
  await authoringAction(page, 'submit').click();
  await expect(authoringRoot(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__authoring.saves)).toMatchObject([{
    display_overrides: { display_name: 'Studio North', tagline: 'Bring your plans' },
    link_buttons: [{ url: 'https://example.test/north' }],
  }]);
});

test('a failed change check blocks saves until the conflicting field has been reviewed', async ({ page }) => {
  await goAuthoring(page, 'reception_page', '', true);
  await authoringField(page, 'tagline').fill('My draft');
  await failEndpoint(page, 'reception.page.get');
  await page.evaluate(() => {
    const saved = (window as any).__authoring.page;
    saved.display_overrides.tagline = 'Newer draft';
    saved.display_overrides.display_name = 'Another studio';
    window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'reception.endpoint_changed', op: 'extend', endpoint_id: '__reception_page__', cursor: Date.now(),
    } });
  });
  const submit = authoringAction(page, 'submit');
  await expect(authoringRoot(page).getByRole('alert')).toContainText('Could not check');
  await expect(submit).toBeDisabled();
  await failEndpoint(page);
  await authoringAction(page, 'check-page').click();
  await expect(authoringRoot(page).getByRole('alert')).toContainText('Newer draft');
  await authoringAction(page, 'keep-mine').click();
  await expect(authoringField(page, 'tagline')).toHaveValue('My draft');
  await expect(authoringField(page, 'display_name')).toHaveValue('Another studio');
  expect(await endpointCount(page, 'reception.page.upsert')).toBe(0);
  await submit.click();
  await expect(authoringRoot(page)).toHaveCount(0);
});

test('a server without revision checks cannot silently accept a standalone page replacement', async ({ page }) => {
  await goAuthoring(page, 'reception_page', 'legacy_page=1', true);
  await expect(authoringRoot(page).getByRole('alert')).toContainText('Update the server');
  await expect(authoringAction(page, 'submit')).toBeDisabled();
  expect(await endpointCount(page, 'reception.page.upsert')).toBe(0);
});
