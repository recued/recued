import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { planApproval } from '@recued/gateway';
import type { ChatPlanProposal, RecuedServerSignature } from '@recued/contracts';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import type { ChatTurnInput } from '../../../backend/server/src/chat-orchestrator.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import { createSqliteChatPlanStore } from '../../../backend/server/src/storage/chat-plan-store.js';
import { chatHandlerOrchestrator, webclientCaller } from './helpers/handler-fixtures.js';
import { CHAT_INPUT, CHAT_SEND, FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('keeps a competing correction and opens the exact rejected proposal ready for a fresh review', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureChatSchema(db);
    const sessionId = 'revise-email-session';
    const now = () => FIXED_NOW;
    const key = () => new Uint8Array(32).fill(7);
    const store = createChatStore(db, key);
    const plans = createSqliteChatPlanStore(db, key, now);
    const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'revision-browser' };
    store.createSession({ id: sessionId, now: now(), picker_state: { current: 'self' }, model_routing: { current: 'byok' } });
    const addPlan = async (plan_id: string, to: string, turn_id: string, message_id?: string) => {
      const args = { to, subject: 'Invoice', body: 'Your invoice is ready.' };
      const plan: ChatPlanProposal = { plan_id, session_id: sessionId, turn_id, tool: 'mail.send', tier: 1,
        classification: 'write', args, args_hash: planApproval.computePlanArgsHash(args), status: 'proposed', created_at: now() };
      await plans.put(plan);
      if (message_id) await plans.linkTurnToMessage!(sessionId, turn_id, message_id);
      return plan;
    };
    await store.appendMessage({ id: 'original-email-answer', session_id: sessionId, turn_id: 'original-turn',
      role: 'assistant', content: 'Please review this invoice email.', target_server: 'self',
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' },
      ts: now() });
    await addPlan('original-email', 'personal@example.test', 'original-turn', 'original-email-answer');
    await addPlan('competing-email', 'accounts@example.test', 'competing-turn');
    const sent: ChatTurnInput[] = [];
    const orchestrator = chatHandlerOrchestrator(async input => {
      sent.push(input);
      await addPlan('revised-email', 'billing@example.test', 'revision-turn');
      const ack = { turn_id: 'revision-turn' };
      input.on_accepted?.(ack);
      return ack;
    });
    const { handlers } = makeChatHandlers({ store, planApprovalStore: plans, orchestrator, selfSignature: signature, now })!;
    const owner = webclientCaller('paired-owner');
    const routed = new Set(['chat.plans.pending.list', 'chat.plan.request_revision', 'chat.sessions.list', 'chat.session.get', 'chat.send_revision']);
    await page.exposeFunction('__planRevisionRpc', async (method: string, args: never) => {
      if (!routed.has(method)) return undefined;
      try { return { result: await handlers[method as keyof typeof handlers](args, owner) }; }
      catch (error) { return { error: { code: (error as { code?: string }).code ?? 'unavailable', message: String(error) } }; }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __planRevisionRpc(method: string, args: unknown): Promise<unknown> }).__planRevisionRpc(method, args) }));
    await page.setViewportSize({ width: 390, height: 760 });
    await page.goto(`${HARNESS_URL}?settle_reads=1&journey=verification#approvals`);
    const revision = page.getByRole('dialog', { name: 'Request a revision', exact: true });
    const note = revision.getByRole('textbox', { name: 'What should change?' });
    const save = revision.getByRole('button', { name: 'Save correction and open Chat' });

    await page.locator('[data-recued-chat-plan-card="competing-email"]').getByRole('button', { name: /Request a revision/ }).click();
    await note.fill('Use the finance address for this email.');
    await plans.resolve('competing-email', 'approved', now() + 1);
    await save.click();
    await expect(revision.getByRole('status')).toContainText('This proposal is already approved.');
    await expect(note).toHaveValue('Use the finance address for this email.');
    await expect(save).toBeDisabled();
    await revision.getByRole('button', { name: 'Cancel', exact: true }).click();

    const correction = 'Use the customer billing address billing@example.test.';
    await page.locator('[data-recued-chat-plan-card="original-email"]').getByRole('button', { name: /Request a revision/ }).click();
    await note.fill(correction);
    await save.click();
    await expect(page).toHaveURL(/#chat.*original-email/);
    const card = page.locator('[data-recued-chat-route-plan-card][data-plan-id="original-email"]');
    await expect(card).toContainText('Revision requested');
    await expect(card).toContainText(correction);
    const composer = page.locator(`[${CHAT_INPUT}]`);
    await expect(composer).toHaveValue(`Prepare a revised proposal for approval.\n\n${correction}`);
    expect(sent).toHaveLength(0);

    await page.locator(`[${CHAT_SEND}]`).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ session_id: sessionId, revision_of_plan_id: 'original-email', reply_to_message_id: 'original-email-answer' });
    expect((await plans.get('original-email'))?.status).toBe('cancelled');
    expect(await plans.get('revised-email')).toMatchObject({ status: 'proposed', args: { to: 'billing@example.test' } });
  } finally { db.close(); }
});
