/** D-348 §8 — the owner's handlings of bills, as the arrival tests tell them on the composed mail-facts server
 *  (`mail-facts-live-server.ts`): bills in schema.org markup read into facts, each forwarded from Chat by a real run of
 *  the shipped "Forward an email" that asks and is approved, the owner's turns as the chat store keeps them, and the
 *  housekeeping scan that counts them. Slice 2's offer (`d-348-arrival-offers-live.test.ts`) and slice 4's
 *  suggestion (`d-348-arrival-suggestions-live.test.ts`) tell the same story. */

import { expect, vi } from 'vitest';
import type { ChatToolCall, ExecutionSource } from '@recued/contracts';

import { handleExecute } from '../../execute-handler.js';
import type { HousekeepingContext } from '../../housekeeping/registry.js';
import {
  mailRecordId,
  OWNER,
  type bootMailFactsServer,
  type GmailMessage,
  type GmailSent,
} from './mail-facts-live-server.js';

export const FORWARD = 'forward-mail';
export const ACCOUNTANT = 'books@accountant.example';
export const SESSION = 'owner-chat';
/** A recipe's run, as Chat starts it from the owner's turn: in the owner's chat, a send or a save asks first. */
const chatSource = (turn_id: string): ExecutionSource =>
  ({ channel: 'chat', actor: 'user_self', chat_session_id: SESSION, user_id: 'owner', turn_id }) as ExecutionSource;
export const DAY = 86_400_000;

/** A bill in schema.org markup (the standards pass reads it with no template): its issuer and its own invoice
 *  number, so each is a bill of its own. */
export const bill = (id: string, at: number, issuer: string, invoice: string): GmailMessage => {
  const domain = `${issuer.toLowerCase().replace(/[^a-z]+/gu, '-')}.example`;
  return {
    id,
    at,
    raw: [
      `From: "${issuer}" <billing@${domain}>`,
      `To: ${OWNER}`,
      `Subject: Your ${issuer} bill ${invoice}`,
      `Message-ID: <${id}@${domain}>`,
      `Date: ${new Date(at).toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      `Your ${issuer} bill ${invoice} is ready.`,
      '--b1',
      'Content-Type: text/html; charset=utf-8',
      '',
      `<html><head><script type="application/ld+json">${JSON.stringify({
        '@context': 'http://schema.org',
        '@type': 'Invoice',
        provider: { '@type': 'Organization', name: issuer },
        confirmationNumber: invoice,
        paymentStatus: 'http://schema.org/PaymentDue',
        paymentDueDate: new Date(at + 20 * DAY).toISOString().slice(0, 10),
        totalPaymentDue: { '@type': 'PriceSpecification', price: '42.10', priceCurrency: 'USD' },
      })}</script></head><body><p>Your ${issuer} bill ${invoice} is ready.</p></body></html>`,
      '--b1--',
      '',
    ].join('\r\n'),
  };
};

export type Live = Awaited<ReturnType<typeof bootMailFactsServer>>;


const picker = { display_name: 'Self', signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } } as const;
let ts = Date.now() - DAY;

/** One of the owner's turns in the app's chat, as the chat store keeps it: the prompt, then the answer and its calls. */
export const turn = async (live: Live, turn_id: string, calls: ChatToolCall[],
  request = 'Forward this bill to my accountant.'): Promise<void> => {
  const chat = live.app.chatStoreRef!;
  const base = {
    session_id: SESSION, turn_id, target_server: 'self' as const, picker_at_send: picker,
    model_used: { provider: 'test', model_id: 'test' },
    execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: SESSION, user_id: 'local-owner', turn_id },
  };
  await chat.appendMessage({ ...base, id: `${turn_id}-u`, role: 'user', content: request,
    ts: ++ts, source_lifecycle: 'finalized' } as never);
  await chat.appendMessage({ ...base, id: `${turn_id}-a`, role: 'assistant', content: 'Forwarded.', ts: ++ts, tool_calls: calls,
    source_lifecycle: 'finalized' } as never);
};

export const call = (tool_name: string, args: unknown, extra: Partial<ChatToolCall> = {}): ChatToolCall =>
  ({ tool_name, tier: tool_name.includes('/') ? 2 : 1, args, status: 'ok', started_at: ts, completed_at: ts + 1, ...extra });

/** The owner has Chat run a recipe on what its turn read, in the order Chat keeps it: the turn's reads and the run's
 *  call, which asks first (a run held for approval comes back to Chat `ok` with its run, `chat-tool-handlers.ts`), and
 *  the turn ends. What it returns is the owner's yes, once the run is done: its settled row joins the session
 *  (`chat-run-settled-sink.ts`) before the scan reads it. */
export const askFromChat = async (live: Live, turn_id: string, recipe_id: string, config: Record<string, unknown>,
  reads: () => ChatToolCall[], opts: { readonly viaRun?: boolean; readonly search?: string; readonly request?: string } = {},
): Promise<() => Promise<string>> => {
  const audit = live.storage.auditLog!;
  const chat = live.app.chatStoreRef!;
  if (chat.getSession(SESSION) === null) chat.createSession({ id: SESSION, now: ts });
  const before = new Set((await audit.listByRecipe(recipe_id)).map((entry) => entry.run_id));
  await expect(handleExecute(live.execution.executeDeps, { recipe_id, config, trigger_source: 'manual',
    execution_source: chatSource(turn_id) } as never)).resolves.toMatchObject({ awaiting_approval: true });
  const held = (await audit.listByRecipe(recipe_id)).find((entry) => !before.has(entry.run_id))!;
  await turn(live, turn_id, [
    ...reads(),
    // The model can run the recipe with its own tool, found by searching its tools, or with `recipe.run` naming it,
    // noting its request first either way (slice 3 saw both, live; neither the search nor the note is handling).
    ...(opts.viaRun === true
      ? [call('request.dissection', { kind: 'action' }),
        call('recipe.run', { recipe_id: `recued-core/${recipe_id}`, config }, { run_id: held.run_id })]
      : [call('tools.search', { query: opts.search ?? recipe_id }), call('request.dissection', { kind: 'action' }),
        call(`recued-core/${recipe_id}`, config, { run_id: held.run_id })]),
  ], opts.request);
  return async () => {
    // A run the owner starts asks "Run it once?" (`run_once`), not an automation's approve.
    await live.execution.notificationBlock!.submitAnswer({ ask_id: held.ask_id!, option: 'run_once', via: 'ui' });
    await vi.waitFor(async () => {
      expect((await audit.get(held.run_id))?.commit_status).toBe('succeeded');
    }, { timeout: 15_000 });
    return held.run_id;
  };
};

/** The owner forwards one bill from Chat: the turn reads the email by its id and calls the forward. */
export const forwardFromChat = async (live: Live, turn_id: string, record_id: string,
  settings: Record<string, unknown> = { to: [ACCOUNTANT] }, viaRun = false, request?: string): Promise<string> =>
  (await askFromChat(live, turn_id, FORWARD, { slug: 'work', record_id, ...settings }, () => [call('mail.read', { slug: 'work', record_id })],
    { viaRun, search: 'forward an email', ...(request !== undefined ? { request } : {}) }))();

/** The housekeeping scan, stepped until it has counted what it read. */
export const scan = async (live: Live): Promise<void> => {
  const task = live.collection.arrivalMeasure!;
  const ctx = { now: () => Date.now() } as HousekeepingContext;
  for (let i = 0; i < 5; i++) {
    const step = await task.step(ctx, { kind: 'time', last_seen_at: 0 }, 60_000);
    if (step.status === 'complete') return;
  }
  throw new Error('the scan did not finish');
};

/** Three Acme Power bills the owner forwards, an older one left alone, and a bill from another issuer. */
export const story = async (live: Live, sent: GmailSent[], settings?: (n: number) => Record<string, unknown>,
  viaRun?: (n: number) => boolean, request?: (n: number) => string) => {
  const now = Date.now();
  const mailbox = [
    bill('a0', now - 40 * DAY, 'Acme Power', 'INV-0'),
    bill('b1', now - 35 * DAY, 'Beta Gas', 'BG-1'),
    bill('a1', now - 30 * DAY, 'Acme Power', 'INV-1'),
    bill('a2', now - 20 * DAY, 'Acme Power', 'INV-2'),
    bill('a3', now - 10 * DAY, 'Acme Power', 'INV-3'),
  ];
  await live.firstSync(mailbox, sent);
  for (const [n, id] of ['a1', 'a2', 'a3'].entries()) {
    await forwardFromChat(live, `t-${id}`, mailRecordId(id), settings?.(n), viaRun?.(n), request?.(n));
  }
  await scan(live);
  return mailbox;
};
