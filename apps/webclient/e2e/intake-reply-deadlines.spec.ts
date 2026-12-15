import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  INTAKE_REPLY_PAGE_SIZE, RpcError, intakeReplyHref, normalizeMailSend, type MailDraft, type MailDraftCreateRequest,
  type IntakeReplyChange, type IntakeReplyChangeResult, type IntakeReplyListRequest, type IntakeReplyPage, type ReceptionRecordAnswer,
} from '@recued/contracts';
import {
  createIntakeReplyFixture, REPLY_ADDRESS, REPLY_CALENDAR_ID, REPLY_DUE, REPLY_FORM_ID, REPLY_FORM_NAME, REPLY_RECEIVED,
} from '../../../backend/server/src/__tests__/helpers/intake-reply-fixture.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

declare global {
  interface Window {
    __intakeReplyFixtureRpc(method: string, args: unknown): Promise<unknown>;
  }
}

installFullAppHooks();

const installIntakeReplies = async (page: Page, fixture: ReturnType<typeof createIntakeReplyFixture>, options: {
  answers: (submissionId: string) => readonly ReceptionRecordAnswer[];
  change?: (input: IntakeReplyChange) => Promise<IntakeReplyChangeResult>;
  list?: (input: IntakeReplyListRequest) => IntakeReplyPage | Promise<IntakeReplyPage>;
}) => {
  const drafts = new Map<string, MailDraft>();
  const change = options.change ?? fixture.replies.change;
  await page.exposeFunction('__intakeReplyFixtureRpc', async (method: string, args: unknown) => {
    const input = args as Record<string, unknown> | undefined;
    try {
      switch (method) {
        case 'reception.endpoints.list': return { result: { endpoints: [{ ...fixture.endpoint, enabled: true }] } };
        case 'reception.endpoint.access_log': return { result: { entries: [] } };
        case 'reception.intake_replies.settings': return { result: fixture.replies.settings(String(input?.endpoint_id)) };
        case 'reception.intake_replies.change': return { result: await change(args as IntakeReplyChange) };
        case 'reception.intake_replies.list':
          return { result: await (options.list ?? fixture.replies.list)(args as IntakeReplyListRequest) };
        case 'reception.intake_replies.read': return { result: fixture.replies.read(String(input?.submission_id)) };
        case 'reception.record.open': {
          const record = fixture.submissions.findById(String(input?.record_id));
          if (!record) throw new RpcError('not_found', 'No such request.', 404);
          return { result: { record, form_name: REPLY_FORM_NAME, visitor_email: REPLY_ADDRESS,
            answers: options.answers(record.submission_id) } };
        }
        case 'collection.listInstances': return { result: { instances: [] } };
        case 'work_entity.source.list': return { result: { sources: [] } };
        case 'work_entity.list': return { result: { entities: [], total: 0 } };
        case 'collection.mail.list':
          return { result: { instances: [{ slug: 'work', adapter_type: 'gmail', account_email: 'owner@example.test', send_capable: true }] } };
        case 'mail.drafts.create': {
          const { idempotency_key, content } = args as MailDraftCreateRequest;
          const prior = drafts.get(idempotency_key);
          if (prior) return { result: prior };
          const draft: MailDraft = { draft_id: 'mad_' + randomUUID(), incarnation: randomUUID(), revision: 1,
            content, origin_contract_id: null, created_at: fixture.now(), updated_at: fixture.now() };
          drafts.set(idempotency_key, draft);
          return { result: draft };
        }
        case 'mail.drafts.get': return { result: [...drafts.values()].find(draft => draft.draft_id === input?.draft_id) };
        case 'execute': {
          const mail = normalizeMailSend(input?.config as Record<string, unknown>);
          const assert = await fixture.replies.guardSend(mail);
          assert();
          const lease = fixture.claims.claim({ reconciliation_id: mail.reconciliation_id!, sender_slug: mail.instance,
            recipient: REPLY_ADDRESS, subject: mail.subject, proof_kind: 'envelope', now: fixture.now() }).claim;
          fixture.claims.markSent({ reconciliation_id: lease.reconciliation_id, expected_revision: lease.revision,
            provider_message_id: '<intake-reply@fixture>', sent_at: fixture.now(), now: fixture.now() });
          return { result: { success: true } };
        }
        default: return undefined;
      }
    } catch (cause) {
      return { error: { code: cause instanceof RpcError ? cause.code : 'unavailable',
        message: cause instanceof Error ? cause.message : String(cause) } };
    }
  });
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => window.__intakeReplyFixtureRpc(method, args) });
    setInterval(() => window.__app?.fireMessage({ type: 'server_heartbeat', ts: Date.now() }), 1_000);
  });
  return drafts;
};

test('sets a reply deadline and handles each overdue intake request from its exact record', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const fixture = createIntakeReplyFixture();
  const firstId = 'enquiry-fit-out';
  const secondId = 'enquiry-other';
  try {
    const drafts = await installIntakeReplies(page, fixture, {
      answers: id => [{ label: 'Project', value: id === firstId ? 'Workshop fit-out' : 'Electrical inspection' }],
    });

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple#reception/endpoints/' + REPLY_FORM_ID);
    await page.getByRole('link', { name: 'Reply deadline', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Reply by the next working day' }).check();
    await page.getByRole('combobox', { name: 'Time zone' }).fill('America/Los_Angeles');
    await page.getByLabel('Closure calendar').selectOption(REPLY_CALENDAR_ID);
    await page.getByRole('button', { name: 'Save reply deadline' }).click();
    await expect(page.getByText('Reply deadline saved.')).toBeVisible();

    await fixture.submit(firstId);
    await fixture.submit(secondId);
    fixture.accept(firstId);
    fixture.accept(secondId);
    fixture.setNow(REPLY_DUE + 60_000);
    await page.evaluate(() => { location.hash = '#today'; });
    await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
    const overdue = page.locator('[data-today-group="overdue"]');
    const open = (id: string) => overdue.locator(`a[href="${intakeReplyHref(id)}"]`);
    await expect(open(firstId)).toHaveAccessibleName(REPLY_FORM_NAME);
    await open(firstId).click();
    await expect(page.getByText('Workshop fit-out', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: 'Subject', exact: true }) });
    await expect(dialog.getByRole('textbox', { name: 'Subject', exact: true })).toHaveValue('Re: ' + REPLY_FORM_NAME);
    expect([...drafts.values()][0]?.content.to).toEqual([REPLY_ADDRESS]);
    expect(fixture.replies.read(firstId).status).toBe('waiting');

    await dialog.locator('[data-form-field="body"]').fill('Thank you. We can look at the workshop on Friday.');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Reply confirmed', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Back to Replies due' }).click();
    await expect(page.locator(`a[href="${intakeReplyHref(firstId)}"]`)).toHaveCount(0);
    await page.locator(`a[href="${intakeReplyHref(secondId)}"]`).click();
    await expect(page.getByText('Electrical inspection', { exact: true })).toBeVisible();
    await page.getByText('Record response elsewhere', { exact: true }).click();
    await page.getByLabel('Note (optional)').fill('Called and agreed a date.');
    await page.getByRole('button', { name: 'Record response', exact: true }).click();
    await expect(page.getByText('Called and agreed a date.', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Back to Replies due' }).click();
    await expect(page.getByText('No accepted requests are waiting for a reply.')).toBeVisible();
  } finally {
    fixture.db.close();
  }
});

test('keeps intake reply actions in view and retains a response note through refresh and retry', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const fixture = createIntakeReplyFixture();
  const id = 'enquiry-layout';
  const draft = 'Called Jamie and confirmed the site visit for Thursday.';
  const extraAnswers = Array.from({ length: 12 }, (_, index) => ({
    label: 'Work area ' + (index + 1), value: 'Confirm access, expected work and who can approve changes.',
  }));
  const writes: IntakeReplyChange[] = [];
  try {
    await fixture.setPolicy(true);
    await fixture.submit(id);
    fixture.accept(id);
    fixture.setNow(REPLY_DUE - 1000);
    await installIntakeReplies(page, fixture, {
      answers: () => [...extraAnswers, { label: 'Next step requested', value: 'Send two times for a site visit.' }],
      change: input => {
        writes.push(input);
        if (writes.length === 1) throw new RpcError('connection_lost', 'Acknowledgement lost.', 503);
        return fixture.replies.change(input);
      },
    });

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple#reception/replies');
    await page.locator(`a[href="${intakeReplyHref(id)}"]`).click();
    const sidebar = page.getByRole('complementary', { name: 'Reply details' });
    const deadline = sidebar.getByText(/^Reply by the end of/u);
    const reply = sidebar.getByRole('button', { name: 'Reply', exact: true });
    const refresh = sidebar.getByRole('button', { name: 'Refresh status', exact: true });
    const record = sidebar.getByRole('button', { name: 'Record response', exact: true });
    await expect(sidebar.getByText('Awaiting reply', { exact: true })).toBeVisible();
    const lastAnswer = page.getByText('Send two times for a site visit.', { exact: true });
    await lastAnswer.scrollIntoViewIfNeeded();
    await expect(lastAnswer).toBeInViewport({ ratio: 1 });
    await expect(deadline).toBeInViewport({ ratio: 1 });
    await expect(reply).toBeInViewport({ ratio: 1 });

    await sidebar.getByText('Record response elsewhere', { exact: true }).press('Enter');
    const note = sidebar.getByRole('textbox', { name: 'Note (optional)' });
    await note.fill(draft);
    await note.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(7, 17));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(note).toBeFocused();
    await expect(note).toHaveValue(draft);
    fixture.setNow(REPLY_DUE + 1000);
    await refresh.press('Enter');
    await expect(sidebar.getByText('Overdue', { exact: true })).toBeVisible();
    await expect(refresh).toBeFocused();
    await expect(note).toBeVisible();
    await expect(note).toHaveValue(draft);
    expect(await note.evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd])).toEqual([7, 17]);
    expect(writes).toHaveLength(0);

    await page.setViewportSize(desktop);
    await expect(note).toHaveValue(draft);
    await record.press('Enter');
    await expect(sidebar.getByRole('status')).toContainText('The connection dropped');
    await expect(note).toHaveValue(draft);
    expect(fixture.replies.read(id).status).toBe('waiting');
    await record.press('Enter');
    await expect(sidebar.getByText(draft, { exact: true })).toBeVisible();
    expect(fixture.replies.read(id)).toMatchObject({ status: 'handled_elsewhere', note: draft });
    expect(writes).toEqual([
      { action: 'record_elsewhere', submission_id: id, note: draft },
      { action: 'record_elsewhere', submission_id: id, note: draft },
    ]);
    await expect(note).toBeHidden();
  } finally {
    fixture.db.close();
  }
});

test('keeps reply pagination usable on timeout and returns to the selected request or its successor', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const fixture = createIntakeReplyFixture();
  const offsets: number[] = [];
  const pageSize = INTAKE_REPLY_PAGE_SIZE;
  let timeout = true;
  try {
    await fixture.setPolicy(true);
    for (let index = 1; index <= pageSize + 3; index++) {
      fixture.setNow(REPLY_RECEIVED + index * 120_000);
      const id = 'reply-' + String(index).padStart(2, '0');
      await fixture.submit(id);
      fixture.accept(id);
    }
    fixture.setNow(REPLY_DUE + 1000);
    const pageTwo = fixture.replies.list({ offset: pageSize }).replies;
    const selected = pageTwo[1]!.submission_id;
    const successor = pageTwo[2]!.submission_id;
    await installIntakeReplies(page, fixture, {
      answers: id => [{ label: 'Request reference', value: id }],
      list: input => {
        const offset = input.offset ?? 0;
        offsets.push(offset);
        if (timeout && offset === pageSize) {
          timeout = false;
          throw new RpcError('timeout', 'The queue read timed out.', 504);
        }
        return fixture.replies.list(input);
      },
    });

    await page.goto(HARNESS_URL + '?journey=verification&server_profiles=multiple#reception/replies');
    const queue = page.locator('[data-intake-reply-worklist]');
    const range = queue.locator('[data-reply-range]');
    const next = queue.getByRole('button', { name: 'Next page', exact: true });
    await expect(next).toBeInViewport({ ratio: 1 });
    await queue.evaluate(panel => {
      const scroller = panel.closest<HTMLElement>('[data-recued-webclient-content]')!;
      scroller.scrollTop = scroller.scrollHeight;
    });
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.press('Enter');
    const retry = queue.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(range).toHaveText('Requests 1–40');
    await expect(queue.getByRole('listitem')).toHaveCount(pageSize);
    await retry.press('Enter');
    await expect(range).toHaveText('Requests 41–43');
    await expect(queue.getByRole('heading', { name: 'Replies due', exact: true })).toBeFocused();

    const open = queue.locator(`a[href="${intakeReplyHref(selected)}"]`);
    const detail = page.locator('[data-intake-reply-detail]');
    const back = detail.getByRole('link', { name: 'Back to Replies due', exact: true });
    await open.press('Enter');
    await expect(detail.getByText(selected, { exact: true })).toBeVisible();
    await back.press('Enter');
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(range).toHaveText('Requests 41–43');

    await open.press('Enter');
    await expect(detail.getByText(selected, { exact: true })).toBeVisible();
    await page.goBack();
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(range).toHaveText('Requests 41–43');

    await open.press('Enter');
    await expect(detail.getByText(selected, { exact: true })).toBeVisible();
    await detail.getByText('Record response elsewhere', { exact: true }).press('Enter');
    await detail.getByRole('button', { name: 'Record response', exact: true }).press('Enter');
    await expect(detail.getByRole('status')).toHaveText('Response recorded.');
    await back.press('Enter');
    const successorLink = queue.locator(`a[href="${intakeReplyHref(successor)}"]`);
    await expect(successorLink).toBeFocused();
    await expect(open).toHaveCount(0);
    await expect(range).toHaveText('Requests 41–42');

    await successorLink.press('Enter');
    await expect(detail.getByText(successor, { exact: true })).toBeVisible();
    for (const pending of fixture.replies.list({ offset: pageSize }).replies) {
      await fixture.replies.change({ action: 'record_elsewhere', submission_id: pending.submission_id });
    }
    const lastRemaining = fixture.replies.list({ offset: 0 }).replies.at(-1)!.submission_id;
    await back.press('Enter');
    await expect(range).toHaveText('Requests 1–40');
    await expect(queue.locator(`a[href="${intakeReplyHref(lastRemaining)}"]`)).toBeFocused();
    expect(offsets).toEqual([0, pageSize, pageSize, pageSize, pageSize, pageSize, pageSize, 0]);
  } finally {
    fixture.db.close();
  }
});
