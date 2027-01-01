/** D-157 P0 - in_doubt reconciliation leaf tests. */

import type { Commit } from '@recued/contracts';
import type {
  Answer,
  AskHandlerFn,
  AskOption,
  NotificationMessage,
} from '@recued/notification';
import { describe, expect, it, vi } from 'vitest';

import {
  buildInDoubtAsk,
  createInDoubtAnswerHandler,
  IN_DOUBT_ASK_OPTIONS,
  IN_DOUBT_HANDLER_KIND,
  momentInWords,
  raiseInDoubtAsks,
  registerInDoubtHandler,
  type InDoubtAnnotationWriter,
  type InDoubtNotifier,
} from '../in-doubt-reconciliation.js';
import { describeCommitCall, describeCommitChange, describeCommitOperation } from '../saga-reconciliation.js';

const DISPATCHED_AT = Date.parse('2026-05-22T17:24:30.123Z');
const ANSWERED_AT = Date.parse('2026-05-22T17:25:10.456Z');

const commit = (overrides: Partial<Commit> = {}): Commit => ({
  commit_id: 'commit-1',
  kind: 'action',
  ingredient: 'mail.send',
  tool: 'mail.sendMessage',
  args: {
    to: 'ada@example.com',
    subject: 'Launch notes',
  },
  status: 'in_doubt',
  source: {
    channel: 'chat',
    actor: 'user_self',
    chat_session_id: 'chat-1',
    user_id: 'user-1',
  },
  channel_session_id: 'chat:chat-1',
  correlation_id: 'corr-1',
  dispatch_depth: 0,
  idempotency_key: 'idem-1',
  dispatched_at: DISPATCHED_AT,
  request_id: 'request-1',
  ...overrides,
});

const answer = (option: string): Answer => ({
  option,
  answered_at: ANSWERED_AT,
});

const payloadFor = (c: Commit): Record<string, unknown> => ({
  commit_id: c.commit_id,
  correlation_id: c.correlation_id,
  dispatched_at: c.dispatched_at,
});

const writer = (): InDoubtAnnotationWriter => ({
  writeReconciliation: vi.fn().mockResolvedValue(undefined),
});

describe('buildInDoubtAsk', () => {
  it('builds a durable ask with the commit identity, exact options, and JSON payload', () => {
    const c = commit({
      commit_id: 'commit-build',
      correlation_id: 'corr-build',
      ingredient: 'calendar.create',
      tool: 'calendar.events.insert',
      dispatched_at: DISPATCHED_AT,
    });

    const ask = buildInDoubtAsk(c);

    // Without a name the question has the call's own id, once.
    expect(ask.message).toEqual({ title: 'Unconfirmed action',
      text: `Recued started “calendar.events.insert” on ${momentInWords(DISPATCHED_AT)} and cannot tell whether it went through. `
        + 'Did it? Recued does not do it again by itself.' });

    expect(ask.options).toBe(IN_DOUBT_ASK_OPTIONS);
    expect(ask.options).toEqual([
      { id: 'sent', label: 'It went through' },
      { id: 'retry', label: 'It did not' },
      { id: 'skip', label: 'I don’t know' },
    ]);
    // 2026-12-25 — no answer starts anything (I-2), so none of them may promise it: "No — retry" did.
    expect(ask.options.map(({ label }) => label).join(' ')).not.toMatch(/retry|again|send|sent/iu);

    expect(ask.handler).toEqual({
      kind: IN_DOUBT_HANDLER_KIND,
      payload: {
        commit_id: c.commit_id,
        correlation_id: c.correlation_id,
        dispatched_at: c.dispatched_at,
      },
    });
    expect(JSON.parse(JSON.stringify(ask.handler.payload))).toEqual(
      ask.handler.payload,
    );
  });
});

// 2026-12-25 — "Recued dispatched “mail-send” (mail-send) at 2026-12-25T20:29:11.133Z, then crashed before the outcome could be
// confirmed. Did it complete?" reached the owner's phone after an email whose mail server was off.
describe('the question, in words', () => {
  it('names the action as its owner knows it and the moment as a person writes it', () => {
    const c = commit({ ingredient: 'mail-send', tool: 'mail-send', dispatched_at: Date.UTC(2026, 11, 25, 20, 29, 11, 133) });
    const named = buildInDoubtAsk(c, row => describeCommitOperation(row, () => ({ slug: 'mail-send', name: 'Send mail' }) as never));
    expect(named.message.text).toBe('Recued started “Send an email” on 25 December 2026 at 20:29 UTC and cannot tell whether it went through. '
      + 'Did it? Recued does not do it again by itself.');
    expect(`${named.message.title ?? ''} ${named.message.text}`).not.toMatch(/dispatch|crash|mail-send|\dT\d|outcome/iu);
  });

  it('tells a call that changed something from one that only read, for the page of a stopped run', () => {
    const operation = (operation_id: string, risk_tier: string) => ({ operation_id, risk_tier });
    const rest = (method: string) => ({ kind: 'rest', method, path_template: '/orders' });
    // Two of its actions go to one address, as creating and voiding an invoice does at QuickBooks.
    const shop = { slug: 'shop', name: 'Shop', risk_tier: 'read',
      operations: { 'order.read': operation('readOrder', 'read'), 'order.create': operation('createOrder', 'write'), 'order.delete': operation('deleteOrder', 'destructive') },
      surfaces: { api: { executes: { 'order.read': rest('GET'), 'order.create': rest('POST'), 'order.delete': rest('POST') } } } };
    const call = (operation: string, args = {}) => commit({ ingredient: 'shop', tool: 'shop', args, sent_by: { step_id: 's', operation } });
    const posted = call('order.create', { connection_kind: 'api', method: 'POST', path: '/orders' });
    const changed = (made: Commit, manifest: object | undefined = shop) => describeCommitChange(made, () => manifest as never);
    const plain = (ingredient: string) => commit({ ingredient, tool: ingredient, sent_by: { step_id: 's' } });
    expect(changed(plain('mail-send'), { slug: 'mail-send', name: 'Send mail', risk_tier: 'write' })).toBe('Send an email');
    expect(changed(plain('acme-ring'), { slug: 'acme-ring', name: 'Ring a bell', risk_tier: 'write' })).toBe('Ring a bell');
    expect(changed(plain('http-get'), { slug: 'http-get', name: 'Read a page', risk_tier: 'read' })).toBeNull();
    expect(changed(posted)).toBe('Create order · Shop');
    expect(changed(call('order.delete', { connection_kind: 'mcp', tool: 'cancel_order' }))).toBe('Delete order · Shop');
    expect(changed(call('order.read', { connection_kind: 'mcp', tool: 'get_order' }))).toBeNull();
    // Its pack removed: its action is known still, else its id is all there is.
    expect(describeCommitChange(posted, () => undefined)).toBe('Create order · Shop');
    expect(describeCommitChange(plain('gone'), () => undefined)).toBe('gone');
    // Recorded before a call said what sent it: its "cancelled" may be an email that went out.
    const { sent_by: _none, ...older } = posted;
    expect(changed({ ...older, status: 'cancelled' })).toBeNull();
    // The owner's "Did it?" names it as well.
    expect(describeCommitOperation(posted, () => shop as never)).toBe('Create order · Shop');
    // The list of a run's calls names every one, a read too. ⛔ Not an older one of an app: its address fits two actions.
    const named = (made: Commit, manifest: object | undefined = shop) => describeCommitCall(made, () => manifest as never);
    expect([posted, call('order.delete'), call('order.read')].map(made => named(made)))
      .toEqual(['Create order · Shop', 'Delete order · Shop', 'Read order · Shop']);
    expect(named({ ...older, status: 'succeeded' })).toBeUndefined();
    const { sent_by: _nothing, ...olderMail } = plain('mail-send');
    expect(named(olderMail, { slug: 'mail-send', name: 'Send mail', risk_tier: 'write' })).toBe('Send an email');
    expect(describeCommitCall(posted, () => undefined)).toBe('Create order · Shop');
    expect(describeCommitCall(plain('gone'), () => undefined)).toBeUndefined();
  });

  it('a manifest that has only the id for a name leaves the id, said once', () => {
    const c = commit({ ingredient: 'acme-ring', tool: 'acme-ring' });
    const said = buildInDoubtAsk(c, row => describeCommitOperation(row, () => ({ slug: 'acme-ring', name: 'acme-ring' }) as never));
    expect(said.message.text.match(/acme-ring/gu)).toHaveLength(1);
  });
});

describe('createInDoubtAnswerHandler', () => {
  it.each(IN_DOUBT_ASK_OPTIONS.map((option) => option.id))(
    'records a %s reconciliation answer linked to the commit',
    async (option) => {
      const c = commit({
        commit_id: `commit-${option}`,
        correlation_id: `corr-${option}`,
      });
      const w = writer();

      await createInDoubtAnswerHandler(w)(payloadFor(c), answer(option));

      expect(w.writeReconciliation).toHaveBeenCalledTimes(1);
      expect(w.writeReconciliation).toHaveBeenCalledWith({
        commit_id: c.commit_id,
        correlation_id: c.correlation_id,
        answer: option,
        answered_at: ANSWERED_AT,
        event_at: c.dispatched_at,
      });
    },
  );

  it('does not auto-resume a retry answer; the sole effect is the writer call', async () => {
    const calls: string[] = [];
    const annotations: unknown[] = [];
    const recordingWriter = new Proxy(
      {
        writeReconciliation: vi.fn(async (annotation: unknown) => {
          calls.push('writeReconciliation');
          annotations.push(annotation);
        }),
      },
      {
        get(target, property, receiver) {
          if (property in target) {
            return Reflect.get(target, property, receiver);
          }
          return vi.fn(async () => {
            calls.push(String(property));
          });
        },
      },
    ) as InDoubtAnnotationWriter;
    const c = commit({
      commit_id: 'commit-retry',
      correlation_id: 'corr-retry',
    });

    await createInDoubtAnswerHandler(recordingWriter)(
      payloadFor(c),
      answer('retry'),
    );

    expect(calls).toEqual(['writeReconciliation']);
    expect(recordingWriter.writeReconciliation).toHaveBeenCalledTimes(1);
    expect(annotations).toEqual([
      {
        commit_id: 'commit-retry',
        correlation_id: 'corr-retry',
        answer: 'retry',
        answered_at: ANSWERED_AT,
        event_at: DISPATCHED_AT,
      },
    ]);
  });

  it.each([
    [
      'missing commit_id',
      { correlation_id: 'corr-1', dispatched_at: DISPATCHED_AT },
    ],
    [
      'non-string commit_id',
      {
        commit_id: 42,
        correlation_id: 'corr-1',
        dispatched_at: DISPATCHED_AT,
      },
    ],
    [
      'missing correlation_id',
      { commit_id: 'commit-1', dispatched_at: DISPATCHED_AT },
    ],
    [
      'non-string correlation_id',
      {
        commit_id: 'commit-1',
        correlation_id: 42,
        dispatched_at: DISPATCHED_AT,
      },
    ],
    [
      'missing dispatched_at',
      { commit_id: 'commit-1', correlation_id: 'corr-1' },
    ],
    [
      'non-number dispatched_at',
      {
        commit_id: 'commit-1',
        correlation_id: 'corr-1',
        dispatched_at: '2026-05-22T17:24:30.123Z',
      },
    ],
    [
      'NaN dispatched_at',
      {
        commit_id: 'commit-1',
        correlation_id: 'corr-1',
        dispatched_at: Number.NaN,
      },
    ],
    [
      'Infinity dispatched_at',
      {
        commit_id: 'commit-1',
        correlation_id: 'corr-1',
        dispatched_at: Number.POSITIVE_INFINITY,
      },
    ],
  ])('throws on malformed payload: %s', async (_name, payload) => {
    const w = writer();

    await expect(
      createInDoubtAnswerHandler(w)(
        payload as Record<string, unknown>,
        answer('sent'),
      ),
    ).rejects.toThrow(/malformed payload/);
    expect(w.writeReconciliation).not.toHaveBeenCalled();
  });
});

describe('registerInDoubtHandler', () => {
  it('registers gateway.in_doubt and wires the same answer-handler behavior', async () => {
    const w = writer();
    let registered: AskHandlerFn | undefined;
    const notifier: InDoubtNotifier = {
      ask: vi.fn(),
      registerAskHandler: vi.fn((kind, handler) => {
        expect(kind).toBe(IN_DOUBT_HANDLER_KIND);
        registered = handler;
      }),
    };
    const c = commit({
      commit_id: 'commit-registered',
      correlation_id: 'corr-registered',
    });

    registerInDoubtHandler(notifier, w);

    expect(notifier.registerAskHandler).toHaveBeenCalledTimes(1);
    expect(notifier.registerAskHandler).toHaveBeenCalledWith(
      IN_DOUBT_HANDLER_KIND,
      expect.any(Function),
    );
    expect(registered).toEqual(expect.any(Function));

    await registered?.(payloadFor(c), answer('skip'));

    expect(w.writeReconciliation).toHaveBeenCalledTimes(1);
    expect(w.writeReconciliation).toHaveBeenCalledWith({
      commit_id: 'commit-registered',
      correlation_id: 'corr-registered',
      answer: 'skip',
      answered_at: ANSWERED_AT,
      event_at: DISPATCHED_AT,
    });
  });
});

describe('raiseInDoubtAsks', () => {
  it('raises asks only for in_doubt commits and isolates per-commit failures', async () => {
    const askedCommitIds: string[] = [];
    const notifier: InDoubtNotifier = {
      ask: vi.fn(
        async (
          _message: NotificationMessage,
          _options: readonly AskOption[],
          handler,
        ) => {
          const commitId = handler.payload.commit_id;
          if (typeof commitId !== 'string') {
            throw new Error('test expected commit_id payload');
          }
          askedCommitIds.push(commitId);
          if (commitId === 'commit-failed') {
            throw new Error('ask persistence failed');
          }
          return { ask_id: `ask-${commitId}` };
        },
      ),
      registerAskHandler: vi.fn(),
    };
    const commits = [
      commit({ commit_id: 'commit-first', correlation_id: 'corr-first' }),
      commit({
        commit_id: 'commit-skipped',
        correlation_id: 'corr-skipped',
        status: 'succeeded',
      }),
      commit({ commit_id: 'commit-failed', correlation_id: 'corr-failed' }),
      commit({ commit_id: 'commit-later', correlation_id: 'corr-later' }),
    ];

    const result = await raiseInDoubtAsks(notifier, commits);

    expect(notifier.ask).toHaveBeenCalledTimes(3);
    expect(askedCommitIds).toEqual([
      'commit-first',
      'commit-failed',
      'commit-later',
    ]);
    expect(result).toEqual({
      ask_ids: ['ask-commit-first', 'ask-commit-later'],
      skipped: ['commit-skipped'],
      failed: ['commit-failed'],
    });
  });

  it('uses only ask/registerAskHandler on the injected notifier and no channel method', async () => {
    const methodCalls: string[] = [];
    const method = (name: string): unknown =>
      new Proxy(() => undefined, {
        apply: () => {
          methodCalls.push(name);
          if (name === 'ask') return Promise.resolve({ ask_id: 'ask-1' });
          return undefined;
        },
        get: (_target, property) => method(`${name}.${String(property)}`),
      });
    const notifier = new Proxy(
      {},
      { get: (_target, property) => method(String(property)) },
    ) as InDoubtNotifier;

    registerInDoubtHandler(notifier, writer());
    await raiseInDoubtAsks(notifier, [commit()]);

    expect(methodCalls).toEqual(['registerAskHandler', 'ask']);
  });
});
