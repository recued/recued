import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  chatRecordsSeparator, readChatProcedureSelection, RECUED_BUILTIN_SOURCE_ID,
  type InternalToolRegistry, type NoteProcedureRef, type RecuedServerSignature,
} from '@recued/contracts';
import { handleSend, type ChatRpcDeps } from '../chat-handler.js';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { resolveChatProcedures } from '../chat-procedure-context.js';
import { createProcedureAcknowledgments } from '../procedure-acknowledgments.js';
import { newRecipientBrowserToken } from '../reception-recipient-verification.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const EXPIRES = Date.parse('2026-12-08T08:00:00Z');
const NOTE = 'return-procedure';
const SOURCE = RECUED_BUILTIN_SOURCE_ID('note');
const title = 'Replacement procedure';
const approvedText = 'Replace defective items within two business days.';
const draftText = 'Offer replacement the next day.';
const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'fixture' };
const packet = (ref: NoteProcedureRef) => 'How soon will it be replaced?' + chatRecordsSeparator + JSON.stringify({
  kind: 'recued.records_question', version: 1,
  records: [{ record: { kind: 'procedure', id: ref.note_id, approval_id: ref.approval_id }, title }],
});

let db: Database.Database;
let work: ReturnType<typeof createWorkEntityStore>;
beforeEach(() => {
  db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  work = createWorkEntityStore(db);
  work.registerSource({ id: SOURCE, top_tier_kind: 'note', source_kind: 'builtin', source_label: 'Notes', write_capable: true });
  work.writeNote({ id: NOTE, source_id: SOURCE, title, body: approvedText }, NOW);
});
afterEach(() => db.close());

const review = () => work.noteProcedures.review({ note_id: NOTE }, NOW);
const request = (seen = review(), day = '2026-12-07') => ({
  note_id: NOTE, expected_revision: seen.draft.revision, expected_approval_id: seen.current_approval_id,
  review_on: day, time_zone: 'America/Los_Angeles',
});
const approve = () => work.noteProcedures.approve(request(), 'owner', NOW);

it('keeps the reviewed text through history pruning and competing approvals', () => {
  const seen = review();
  const first = approve();
  expect(() => work.noteProcedures.approve(request(seen), 'other-tab', NOW)).toThrow(/approval changed/);
  for (let edit = 1; edit <= 12; edit++) {
    work.writeNote({ ...work.readNote(NOTE)!, body: draftText + ' Revision ' + edit, updated_at: NOW + edit }, NOW + edit);
  }
  expect(work.listNoteVersions(NOTE).versions).toHaveLength(10);
  expect(work.noteProcedures.use(first, NOW).body).toBe(approvedText);
  const newer = approve();
  expect(() => work.noteProcedures.use(first, NOW)).toThrow(/changed/);
  expect(work.noteProcedures.use(newer, NOW).body).toBe(draftText + ' Revision 12');
  expect(work.noteProcedures.review(first, NOW).approval).toMatchObject({ state: 'superseded', body: approvedText });
  expect(work.noteProcedures.list({ query: 'replacement', review_before: '2026-12-08' }, NOW).items).toEqual([newer]);
});

it('uses the day and zone the reviewer chose and makes overdue text reviewable', () => {
  const first = approve();
  expect(first.expires_at).toBe(EXPIRES);
  const read = work.noteProcedures.use;
  expect(resolveChatProcedures(packet(first), true, read, EXPIRES - 1)?.modelMessage).toContain(approvedText);
  expect(() => resolveChatProcedures(packet(first), true, read, EXPIRES)).toThrow(/Review this procedure/);
  expect(work.noteProcedures.review(first, EXPIRES).approval).toMatchObject({ state: 'review_due', body: approvedText });
  expect(() => resolveChatProcedures(packet(first), false, read, NOW)).toThrow(/owner chat/);
});

it('keeps invitations and receipts revision-specific across retries, verified sessions and resends', async () => {
  const first = approve();
  const sender = 'studio';
  const emails = ['maya@example.test', 'alex@example.test'];
  const invitations: Array<{ email: string; url: URL }> = [];
  let sentCode = '';
  let at = NOW;
  let paused = true;
  const service = createProcedureAcknowledgments({
    db, procedures: work.noteProcedures, getPepper: () => Buffer.alloc(32, 5),
    getShareBaseUrl: () => 'https://studio.example.test', now: () => at, isPaused: () => paused,
    mailer: {
      senders: () => [{ slug: sender, email: 'office@example.test' }],
      senderIdentity: slug => slug === sender ? 'studio-connection' : null,
      sendInvitation: async (recipient, link, _attempt, check) => {
        check();
        invitations.push({ email: recipient.email, url: new URL(link) });
      },
      sendCode: async (recipient, code, check) => {
        expect(recipient.email).toBe(emails[0]);
        check();
        sentCode = code;
      },
    },
  });
  const input = { ...first, action: 'invite' as const, sender, emails, request_id: randomUUID() };
  const requested = service.send(input, 'owner');
  expect(service.send(input, 'owner')).toEqual(requested);
  expect(() => service.send({ ...input, emails: [emails[0]!] }, 'owner')).toThrow(/request changed/);
  await service.deliver();
  expect(invitations).toHaveLength(0);
  paused = false;
  await Promise.all([service.deliver(), service.deliver()]);
  expect(invitations.map(row => row.email).sort()).toEqual([...emails].sort());

  const credentials = (url: URL) => ({ id: url.pathname.split('/').at(-1)!, token: url.searchParams.get('t')! });
  const maya = credentials(invitations.find(item => item.email === emails[0])!.url);
  const alex = credentials(invitations.find(item => item.email === emails[1])!.url);
  const browser = newRecipientBrowserToken();
  expect(service.readPublic(maya.id, maya.token, browser)).toBeUndefined();
  expect(service.acknowledge(maya.id, maya.token, browser)).toBeUndefined();
  expect(await service.requestCode(maya.id, maya.token, browser)).toEqual({ deliveryConfirmed: true });
  expect(service.verifyCode(maya.id, maya.token, newRecipientBrowserToken(), sentCode)).toBeUndefined();
  const verified = service.verifyCode(maya.id, maya.token, browser, sentCode)!;
  expect(service.readPublic(alex.id, alex.token, verified.token)).toBeUndefined();
  work.writeNote({ ...work.readNote(NOTE)!, body: draftText }, at + 1);
  expect(service.readPublic(maya.id, maya.token, verified.token)).toMatchObject({
    snapshot: { approval_id: first.approval_id, body: approvedText }, acknowledged_at: null,
  });
  expect(service.acknowledge(maya.id, maya.token, verified.token)).toBe(at);
  at += 60_000;
  expect(service.acknowledge(maya.id, maya.token, verified.token)).toBe(NOW);
  const resend = { ...first, action: 'resend' as const, sender, ids: [alex.id], request_id: randomUUID() };
  expect(() => service.send({ ...resend, ids: [alex.id, maya.id] }, 'owner')).toThrow(/request changed/);
  expect(service.list(first).recipients.find(row => row.id === alex.id)?.delivery).toBe('sent');
  service.send(resend, 'owner');
  service.send(resend, 'owner');
  await service.deliver();
  expect(invitations.map(row => row.email)).toEqual(expect.arrayContaining([emails[0], emails[1]]));
  expect(invitations.filter(row => row.email === emails[1])).toHaveLength(2);

  const next = work.noteProcedures.approve(request(), 'owner', at);
  expect(() => service.send({ ...input, request_id: randomUUID() }, 'owner')).toThrow(/current procedure/);
  const second = service.send({ ...next, action: 'invite', sender, emails: [emails[0]!], request_id: randomUUID() }, 'owner');
  expect(second.recipients).toEqual([expect.objectContaining({ email: emails[0], acknowledged_at: null })]);
  expect(second.history).toEqual([
    expect.objectContaining({ approval_id: next.approval_id, acknowledged: 0, requested: 1 }),
    expect.objectContaining({ approval_id: first.approval_id, acknowledged: 1, requested: 2 }),
  ]);
  expect(service.list(first).recipients.find(row => row.id === maya.id)?.acknowledged_at).toBe(NOW);
  at = EXPIRES;
  expect(service.readPublic(maya.id, maya.token, verified.token)).toBeUndefined();
});

it('loads only the approved revision into the model turn and retains its exact source on the saved message', async () => {
  const approval = approve();
  work.writeNote({ ...work.readNote(NOTE)!, body: draftText, updated_at: NOW + 1 }, NOW + 1);
  ensureChatSchema(db);
  const store = createChatStore(db);
  store.createSession({ id: 's', now: NOW });
  const registry: InternalToolRegistry = {
    list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => { throw new Error('No tool call expected'); }, subscribeRefresh: () => () => undefined,
  };
  const modelInputs: string[] = [];
  const readChatProcedure = (ref: NoteProcedureRef) => work.noteProcedures.use(ref, NOW);
  let serial = 0;
  const real = createChatOrchestrator({
    chatStore: store, registry, readChatProcedure, broadcast: { emit: () => undefined }, selfSignature: signature,
    now: () => NOW, mintId: () => 'fixture-' + ++serial,
    executeAiCall: async (_manifest, input) => {
      modelInputs.push(JSON.stringify(input));
      return { body: { response: 'Within two business days.', events: [], tool_calls: [] } };
    },
  });
  const turns: ReturnType<typeof real.runTurn>[] = [];
  const deps = { store, selfSignature: signature, orchestrator: {
    ...real, runTurn: (input: ChatTurnInput) => { const turn = real.runTurn(input); turns.push(turn); return turn; },
  } } satisfies Pick<ChatRpcDeps, 'store' | 'selfSignature' | 'orchestrator'>;
  await handleSend(deps as ChatRpcDeps, { session_id: 's', message: packet(approval), picker_state: { current: 'self' } });
  await Promise.all(turns);
  expect(modelInputs[0]).toContain(approvedText);
  expect(modelInputs[0]).not.toContain(draftText);
  const user = (await store.listMessages('s')).find(row => row.role === 'user');
  expect(user?.content).not.toContain(approvedText);
  expect(readChatProcedureSelection(user!.content)?.refs).toEqual([{ note_id: NOTE, approval_id: approval.approval_id }]);
});

it('replays an accepted send after expiry and checks again before starting the queued turn', async () => {
  const approval = approve();
  ensureChatSchema(db);
  const store = createChatStore(db);
  store.createSession({ id: 's', now: NOW });
  let now = NOW;
  let paused = true;
  const readChatProcedure = (ref: NoteProcedureRef) => work.noteProcedures.use(ref, now);
  const registry: InternalToolRegistry = {
    list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => { throw new Error('No tool call expected'); }, subscribeRefresh: () => () => undefined,
  };
  const model = vi.fn(async () => { throw new Error('An expired approval should not reach the model'); });
  const base = createChatOrchestrator({
    chatStore: store, registry, readChatProcedure, broadcast: { emit: () => undefined }, selfSignature: signature,
    now: () => now, executeAiCall: model,
  });
  const orchestrator = withQueuedChatTurns(base, { db, store, readChatProcedure, isPaused: () => paused, pollMs: 10 });
  const deps = { store, selfSignature: signature, orchestrator } as ChatRpcDeps;
  const send = {
    session_id: 's', message: packet(approval), picker_state: { current: 'self' }, submission_id: 'same-send',
  };
  const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const first = await handleSend(deps, send);
    now = EXPIRES;
    await expect(handleSend(deps, send)).resolves.toMatchObject({ turn_id: first.turn_id, disposition: 'replayed' });
    await expect(handleSend(deps, { ...send, submission_id: 'new-send', repeat: true }))
      .rejects.toMatchObject({ code: 'note_procedure_review_due' });
    paused = false;
    await vi.waitFor(async () => expect((await orchestrator.turnQueue!.snapshot('s')).turns[0]?.status).toBe('failed'));
    expect(model).not.toHaveBeenCalled();
    expect(await store.listMessages('s')).toEqual([]);
  } finally {
    orchestrator.turnQueue?.close();
    report.mockRestore();
  }
});
