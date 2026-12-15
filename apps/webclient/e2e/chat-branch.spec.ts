import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import type { ChatSessionBranchRequest } from '@recued/contracts';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import { chatHandlerOrchestrator, webclientCaller } from './helpers/handler-fixtures.js';
import { recordChatMessage } from '../src/chat/record-context.js';
import { readSelectedRecordsWire } from '../src/chat/selected-records.js';
import { CHAT_INPUT, CHAT_MESSAGE, CHAT_SEND, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'chat-branch-browser' };
type FixtureReply = { result: unknown } | { error: { code: string; message: string } };

async function openOriginal(
  page: Page,
  store: ReturnType<typeof createChatStore>,
  intercept: (method: string, args: Record<string, unknown>) => FixtureReply | undefined,
) {
  const { handlers } = makeChatHandlers({ store, selfSignature: signature, orchestrator: chatHandlerOrchestrator() })!;
  const client = webclientCaller('paired-browser');
  await page.exposeFunction('__chatBranchRpc', async (method: string, args: Record<string, unknown>) => {
    try {
      if (['chat.session.get', 'chat.session.branch', 'chat.sessions.list'].includes(method)) {
        const result = await handlers[method as keyof typeof handlers](args as never, client);
        return intercept(method, args) ?? { result };
      }
      return intercept(method, args);
    } catch (error) {
      return { error: { code: (error as { code?: string }).code ?? 'unavailable',
        message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => Object.assign(window, {
    __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __chatBranchRpc(method: string, args: unknown): Promise<unknown> }).__chatBranchRpc(method, args),
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?chat-branch=1#chat/session/original`);
}

test('branches from an earlier answer and opens the same chat after a lost reply', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureChatSchema(db);
    const store = createChatStore(db, () => Buffer.alloc(32, 42));
    store.createSession({ id: 'original', title: 'Release plan' });
    const append = (id: string, role: 'user' | 'assistant', content: string, ts: number) => store.appendMessage({
      id, session_id: 'original', role, content, ts, target_server: 'self',
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' },
    });
    await append('question', 'user', 'Plan the first rollout', 1);
    await append('selected', 'assistant', 'Start with a small group.', 2);
    await append('later', 'assistant', 'Later answer about the full release.', 3);
    const requests: ChatSessionBranchRequest[] = [];
    await openOriginal(page, store, (method, args) => {
      if (method === 'chat.session.branch') {
        requests.push(args as unknown as ChatSessionBranchRequest);
        if (requests.length === 1) return { error: { code: 'connection_lost', message: 'Branch acknowledgement was lost.' } };
      }
      return undefined;
    });
    const selected = page.locator(`[${CHAT_MESSAGE}="selected"]`);
    const action = selected.getByRole('button', { name: 'Branch from this answer' });
    const drafts = page.locator(`[${CHAT_INPUT}]`);
    await expect(action).toBeVisible();
    await drafts.fill('An unsent note for the original chat');
    await action.focus();
    await action.press('Enter');
    await expect(selected.getByRole('alert')).toContainText('The connection dropped');
    await expect(action).toBeFocused();
    expect(store.listSessions()).toHaveLength(2);
    await action.press('Enter');

    const branch = store.listSessions().find(session => session.id !== 'original')!.id;
    const heading = page.getByRole('heading', { name: 'Branch of Release plan' });
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`#chat/session/${branch}$`));
    await expect(page.getByText('Plan the first rollout', { exact: true })).toBeVisible();
    await expect(page.getByText('Start with a small group.', { exact: true })).toBeVisible();
    await expect(page.getByText('Later answer about the full release.', { exact: true })).toHaveCount(0);
    await expect(drafts).toHaveValue('');
    await expect(page.getByRole('link', { name: 'Original answer' })).toHaveAttribute('href', '#chat/session/original/answer/selected');
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[0]).toMatchObject({ session_id: 'original', message_id: 'selected' });
    expect(store.listSessions()).toHaveLength(2);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);

    await page.goBack();
    await expect(page).toHaveURL(/#chat\/session\/original\/answer\/selected$/);
    await expect(selected).toBeFocused();
    await expect(drafts).toHaveValue('An unsent note for the original chat');
    await drafts.fill('');
    await page.goForward();
    await expect(heading).toBeVisible();
    await page.reload();
    await expect(heading).toBeVisible();
    await page.getByRole('link', { name: 'Original answer' }).click();
    await expect(selected).toBeFocused();
  } finally {
    db.close();
  }
});

test('revises a sent question with its selected record and sends only from the new branch', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureChatSchema(db);
    const store = createChatStore(db, () => Buffer.alloc(32, 42));
    store.createSession({ id: 'original', title: 'Rollout planning' });
    const note = { _kind: 'note', id: 'release-dates', source_id: 'recued.note', created_at: 1,
      title: 'Release dates', body: 'The pilot starts Friday.', sync_state: 'live' };
    const records = readSelectedRecordsWire(JSON.stringify([{ title: note.title, record: {
      kind: 'note', id: note.id, source_id: note.source_id, source_record_id: null, created_at: note.created_at,
    } }]))!;
    const question = 'When should we start?';
    const common = { session_id: 'original', target_server: 'self' as const,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' } };
    await store.appendMessage({ ...common, id: 'setup', role: 'user', content: 'Plan the pilot.', ts: 1 });
    await store.appendMessage({ ...common, id: 'setup-answer', role: 'assistant', content: 'Start with five customers.', ts: 2 });
    const schedule = { schedule_id: 'pilot-check', occurrence_id: 'first-check', revision: 1, due_at: 3, cron: '0 9 * * 1' };
    await store.appendMessage({ ...common, id: 'scheduled', role: 'user', turn_id: 'check-turn', ts: 3,
      execution_source: { channel: 'schedule', actor: 'system', schedule_id: schedule.schedule_id, cron: schedule.cron,
        prompt_schedule: schedule, chat_session_id: 'original', turn_id: 'check-turn' },
      content: 'Run the weekly pilot check.' });
    await store.finalizeMessageSource!({ session_id: 'original', message_id: 'scheduled', candidates: [] });
    await store.appendMessage({ ...common, id: 'question', role: 'user', turn_id: 'rollout-turn', ts: 4,
      execution_source: { actor: 'user_self', channel: 'chat', chat_session_id: 'original', user_id: 'owner', turn_id: 'rollout-turn' },
      content: recordChatMessage(question, { kind: 'records', records }) });
    await store.appendMessage({ ...common, id: 'answer', role: 'assistant', turn_id: 'rollout-turn', ts: 5, content: 'Start on Monday.' });
    await store.finalizeMessageSource!({ session_id: 'original', message_id: 'question', candidates: [] });
    const sends: Array<Record<string, unknown>> = [];
    await openOriginal(page, store, (method, args) => {
      if (method === 'work_entity.get' && args.id === note.id) return { result: { entity: note } };
      if (method === 'chat.send') {
        sends.push(args);
        return { result: { turn_id: 'revision-turn', status: 'succeeded' } };
      }
      return undefined;
    });

    const input = page.locator(`[${CHAT_INPUT}]`);
    const selected = page.locator(`[${CHAT_MESSAGE}="question"]`);
    await input.fill('An unsent note in the original chat');
    await selected.getByRole('button', { name: 'Revise question', exact: true }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(question);
    await expect(page.getByText('Start with five customers.', { exact: true })).toBeVisible();
    await expect(page.getByText('Start on Monday.', { exact: true })).toHaveCount(0);
    await expect(page.getByText(question, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Selected records' }).getByRole('link', { name: note.title }))
      .toHaveAttribute('href', '#data/note/release-dates');
    const branch = store.listSessions().find(session => session.id !== 'original')!.id;
    await expect(page).toHaveURL(new RegExp(`#chat/session/${branch}$`));
    expect(sends).toEqual([]);
    const copied = (await store.listMessages(branch)).find(row => row.content === 'Run the weekly pilot check.')!;
    await expect(page.locator(`[${CHAT_MESSAGE}="${copied.id}"]`).getByRole('button', { name: 'Revise question' })).toHaveCount(0);
    await expect(store.branchSession!({ session_id: branch, message_id: copied.id, kind: 'question', creation_id: randomUUID() }))
      .rejects.toMatchObject({ code: 'bad_request' });

    const revised = 'When can all five customers start?';
    await input.fill(revised);
    await page.locator(`[${CHAT_SEND}]`).click();
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0]).toMatchObject({ session_id: branch, message: recordChatMessage(revised, { kind: 'records', records }) });
    await page.getByRole('link', { name: 'Original question' }).click();
    await expect(selected).toBeFocused();
    await expect(page.getByText('Start on Monday.', { exact: true })).toBeVisible();
    await expect(input).toHaveValue('An unsent note in the original chat');

    const first = page.locator(`[${CHAT_MESSAGE}="setup"]`);
    await first.getByRole('button', { name: 'Revise question', exact: true }).click();
    await expect(input).toHaveValue('Plan the pilot.');
    await expect(page.locator(`[${CHAT_MESSAGE}]`)).toHaveCount(0);
    await page.getByRole('link', { name: 'Original question' }).click();
    await expect(first).toBeFocused();
  } finally {
    db.close();
  }
});
