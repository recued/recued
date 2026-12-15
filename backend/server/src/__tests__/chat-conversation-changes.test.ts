import { afterEach, expect, it } from 'vitest';
import { isReservedLocalRpc, type ChatPlanProposal } from '@recued/contracts';
import { planApproval } from '@recued/gateway';
import { makeChatHandlers } from '../chat-handler.js';
import { withResourceReview } from '../resource-review.js';
import type { WsClient } from '../ws-server.js';
import { ordinaryLocalFixture } from './ordinary-local-mutations-fixture.js';
import { recordsManifest, resourceFixtureDisposers } from './preapproval-resources-fixture.js';

afterEach(async () => { for (const dispose of resourceFixtureDisposers.splice(0).reverse()) await dispose(); });

it('pages confirmed, pending and unconfirmed changes independently of the transcript', async () => {
  const f = await ordinaryLocalFixture();
  const chat = await f.chat();
  const { store, plans, session_id } = chat;
  const now = f.clock.now;
  const base = { session_id, target_server: 'self' as const,
    picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued' as const, version: '1', instance_id: 'changes' } },
    model_used: { provider: 'local', model_id: 'fixture' }, execution_source: f.origin.source };
  const answer = (id: string, turn_id: string, ts: number) =>
    store.appendMessage({ ...base, role: 'assistant', id, turn_id, ts, content: id });
  const { handlers } = makeChatHandlers({
    store, planApprovalStore: plans, orchestrator: chat.orchestrator, selfSignature: base.picker_at_send.signature,
  })!;
  const owner = { client_kind: 'webclient', client_token_id: 'pair-token', token_instance_id: 'owner' } as WsClient;
  const read = handlers['chat.session.changes'];

  await chat.dispatch('execution');
  await answer('confirmed-answer', chat.proposal.turn_id, now + 1);
  await plans.linkTurnToMessage!(session_id, chat.proposal.turn_id, 'confirmed-answer');
  const input = { operation: 'update', args: { id: 'a', expected_version: 1, expected_revision: 0, set: { title: 'Updated a' } } };
  const review = f.execution.executorConfig.resourceReview!.capture(recordsManifest.slug, input)!;
  const proposal = (plan_id: string, nestedSession: string = session_id): ChatPlanProposal => ({
    plan_id, session_id: nestedSession, turn_id: plan_id, tool: 'recipe.run', tier: 1, classification: 'write',
    args: input, args_hash: planApproval.computePlanArgsHash(input), created_at: now + 2, status: 'proposed', resource_review: review,
  });
  for (const id of ['pending-plan', 'unknown-plan', 'bare-success-plan']) {
    await plans.put(proposal(id));
    await answer(id + '-answer', id, now + 3);
    await plans.linkTurnToMessage!(session_id, id, id + '-answer');
  }
  for (const id of ['unknown-plan', 'bare-success-plan']) {
    await plans.resolve(id, 'approved', now + 3);
    await plans.consumeForDispatch!(id, now + 4, 'execution-' + id);
  }
  await plans.recordExecution!('unknown-plan', { status: 'unknown', turn_id: 'execution-unknown-plan' });
  await plans.recordExecution!('bare-success-plan', {
    status: 'completed', turn_id: 'execution-bare-success-plan', result_ref: 'result-without-local-proof',
  });
  for (let i = 0; i < 30; i++) await plans.put(proposal('other-review-' + i));

  const calls = store.toolCalls!;
  await calls.start({ ...base, id: 'standing-call', turn_id: 'standing-turn', role: 'tool', content: 'Update a',
    tool_name: 'recipe.run', recipe_name: 'Update stock', ts: now + 5 });
  await calls.runLocalMutation('standing-call', f.origin.source, review,
    () => withResourceReview(review, () => f.records.execute({ binding: f.bindings.update, args: input.args, principal: 'owner' })));
  await answer('standing-answer', 'standing-turn', now + 6);
  await answer('latest-answer', 'latest-turn', now + 7);

  store.createSession({ id: 'other-chat', now });
  await plans.put(proposal('outside-this-chat', 'other-chat'));
  const args = { session_id };
  expect(isReservedLocalRpc('chat.session.changes')).toBe(true);
  await expect(read(args, { ...owner, client_token_id: undefined })).rejects.toMatchObject({ code: 'unauthorized' });
  await expect(read({ ...args, before: { at: now } } as never, owner)).rejects.toMatchObject({ code: 'bad_request' });
  const tail = await handlers['chat.session.get']({ ...args, limit: 1, mark_seen: false }, owner);
  expect(tail).toMatchObject({ changes_available: true, messages: [{ id: 'latest-answer' }] });
  const first = await read(args, owner);
  const second = await read({ ...args, before: first.next }, owner);
  expect(first.changes).toHaveLength(30);
  expect(second.next).toBeUndefined();
  const changes = [...first.changes, ...second.changes];
  expect(new Set(changes.map(change => change.target.id)).size).toBe(35);
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ target: { kind: 'plan', id: chat.proposal.plan_id, message_id: 'confirmed-answer' },
      state: 'confirmed', kind: 'local_calendar', committed_at: expect.any(Number) }),
    expect.objectContaining({ target: { kind: 'call', id: 'standing-call', message_id: 'standing-answer' },
      state: 'confirmed', kind: 'records', label: 'Update stock' }),
    expect.objectContaining({ target: { kind: 'plan', id: 'pending-plan', message_id: 'pending-plan-answer' }, state: 'awaiting_approval' }),
    expect.objectContaining({ target: { kind: 'plan', id: 'unknown-plan', message_id: 'unknown-plan-answer' }, state: 'unconfirmed' }),
    expect.objectContaining({ target: { kind: 'plan', id: 'bare-success-plan', message_id: 'bare-success-plan-answer' }, state: 'unconfirmed' }),
  ]));
  expect(changes.some(change => change.target.id === 'outside-this-chat')).toBe(false);
  expect(store.listSessions().find(session => session.id === session_id)?.last_seen_message_count).toBe(0);
});
