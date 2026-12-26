/** D-410 slice 12a, step 3 — the AI automation's follow-ups driven live (§12 slice 12a; ruling 29): the owner's watched
 *  emails followed up through the server's own wiring, with a REAL model, the owner's: dev.env's Qwen as the dish's free
 *  pool, as slice 11's drive has it. The outside world is scripted as slice 11 scripts it (the owner, 2026-12-11: *"isnt
 *  mock is enough for the live drive after all we are testing the procedures?"*): the owner's sent email and each reply
 *  are served as Gmail would serve them, a reply with the stamp a delivered one carries; every send is kept at the edge
 *  (nothing leaves); and Gmail's Sent copy of each follow-up is delivered back, as a real one arrives. The owner's email
 *  is three days old when its watch is given, so its first follow-up comes due at once, on the case's own timer.
 *
 *  What a model does is what is under test: the follow-up's words (`aiAutomationFollowUpMessage`, first seen live here),
 *  the rating pass reading a reply for a stop (`asked_to_stop`), and the support turn a reply moves the case to. What it
 *  cannot prove: how a real provider threads the follow-up (the realm's drives showed it for the same reply path); and
 *  D-408's own watch, put in the server's store as the owner's start leaves it (its service is not composed here, and its
 *  rules are tested on their own, `d-410-slice-12a-watch-given.test.ts` and `e2e/mail-watch-automation.spec.ts`).
 *
 *  ⛔ STANDALONE (`vitest.config.ts`'s STANDALONE_DRIVES): out of every other run, by its own command,
 *  `npm run test:d410-outreach-live` (`RECUED_D410_OUTREACH_LIVE=1`). It proves the day it runs: a model's answer can
 *  change with no commit, and a red here is a finding to read, not a flake to retry. From a worktree outside the wrapper's
 *  folder, name the owner's dev.env: `D410_DEV_ENV=/path/to/dev.env`. The key is read here and never printed. Each
 *  scenario writes what happened (each follow-up's words, the case, the asks and the sends, and what failed, if anything)
 *  as a line of `D410_LIVE_REPORT` (default: the temp folder's `d410-live-report.jsonl`), whether it passed or not. */
import { appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { aiAutomationPlaceholdersIn, type RecipeDefinition } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatTurnInput } from '../chat-orchestrator.js';
import { makeAiAutomationCaseRpcHandlers } from '../ai-automation/case-rpc-handler.js';
import { createLLMConfigManager } from '../llm-config.js';
import { createContactStopListStore } from '../storage/contact-stop-list-store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { WsClient } from '../ws-server.js';
import {
  DAY, OWNER, bootMailFactsServer, gmailSentCopy, mailRecordId, type GmailMessage, type GmailSent,
} from './helpers/mail-facts-live-server.js';

// ── The owner's model: dev.env's Qwen ────────────────────────────────────────────────────────────────────────────────

const QWEN = (() => {
  try {
    // The wrapper's dev.env, beside this repo (`D410_DEV_ENV` from a worktree elsewhere).
    const file = process.env.D410_DEV_ENV ?? fileURLToPath(new URL('../../../../../dev.env', import.meta.url));
    const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n')
      .map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#') && line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/u, '$2')]));
    const { RECUED_QWEN_API_KEY: api_key, RECUED_QWEN_MODEL: model, RECUED_QWEN_BASE_URL: base_url } = env;
    return api_key && model && base_url ? { api_key, model, base_url: base_url.replace(/\/+$/u, '') } : undefined;
  } catch {
    return undefined;
  }
})();

/** The network as it was before any scripted Gmail: the model's calls go out on it. */
const network = globalThis.fetch;

/** Where each scenario's report goes: one JSON line each. */
const REPORT = process.env.D410_LIVE_REPORT ?? join(tmpdir(), 'd410-live-report.jsonl');

/** How long one real turn may take, its passes included. */
const TURN_MS = 240_000;

// ── The automation, as the composed tests make it, its follow-ups on ─────────────────────────────────────────────────

const DESK: RecipeDefinition = {
  recipe_id: 'd410-desk',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Front desk', description: 'Hands each new email to the AI automation the dish is.', author: 'recued-core',
    supported_platforms: [], ai_automation: { version: 1 },
  },
  variables: {},
  event_triggers: [{ event: 'data.mail.**.created' }],
  prefetch_steps: [],
  steps: [{
    id: 'hand', op: 'core.mail.hand-to-ai-automation',
    args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' },
  }],
  output: { render: [{ type: 'summary', source: 'step.hand' }], sidebar: [] },
} as RecipeDefinition;

const OWNER_APP = { instance_id: 'webclient-1', client_kind: 'webclient' } as WsClient;

/** The owner's email, as Gmail serves it from Sent: from the owner to one person, its thread its own. */
const ownersEmail = (id: string, to: string, name: string, at: number, subject: string, text: string): GmailMessage => ({
  id, threadId: `th-${id}`, at, labels: ['SENT'],
  raw: [
    `From: ${OWNER}`, `To: ${name} <${to}>`, `Subject: ${subject}`, `Date: ${new Date(at).toUTCString()}`,
    `Message-ID: <${id}@owner.example>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text,
  ].join('\r\n'),
});

/** A message's own Message-ID, as its raw form carries it. */
const messageIdOf = (raw: string): string => /^Message-ID:\s*(<[^>\r\n]+>)/imu.exec(raw)?.[1] ?? '';

/** Their reply to the newest message in the owner's thread, as Gmail serves a delivered one: its sender checked and
 *  passed (the stamp `mx.google.com` adds), threaded by `In-Reply-To` and `References`. */
const theirReply = (
  id: string, thread: GmailMessage, answers: string, from: string, name: string, at: number, subject: string, text: string,
): GmailMessage => {
  const domain = from.split('@')[1]!;
  return {
    id, threadId: thread.threadId!, at,
    raw: [
      `Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@${domain} header.s=s1;\r\n`
        + `       spf=pass smtp.mailfrom=${from};\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`,
      `From: ${name} <${from}>`, `To: ${OWNER}`, `Subject: Re: ${subject}`, `Date: ${new Date(at).toUTCString()}`,
      `Message-ID: <${id}@${domain}>`, `In-Reply-To: ${answers}`, `References: <${thread.id}@owner.example> ${answers}`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text,
    ].join('\r\n'),
  };
};

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A server whose mailbox holds the owner's sent emails, its automation's follow-ups on, Auto switched on as its owner
 *  switches it, and the model the owner's. */
const boot = async (owners: readonly GmailMessage[], notes: ReadonlyArray<{ summary: string; body: string }> = []) => {
  if (QWEN === undefined) throw new Error('The live drive needs dev.env\'s RECUED_QWEN_* (D410_DEV_ENV names it from elsewhere).');
  const f = await bootMailFactsServer([DESK], {
    aiAutomation: { [DESK.recipe_id]: {
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', follows_up: true,
    } },
    sendCapable: true,
  });
  servers.push(f);
  // The owner's free pool: Qwen, at both speeds (a case's turn asks the pool for a fast one; the passes for quality).
  const config = createLLMConfigManager(f.storage.db!);
  for (const speed of ['quality', 'fast'] as const) {
    config.upsertPoolEntry({
      id: `qwen-${speed}`, type: 'api', provider: 'openai-compatible', model: QWEN.model, api_key: QWEN.api_key,
      base_url: QWEN.base_url, speed, supports_json: true, enabled: true,
    });
  }
  // The owner's notes, given to the automation before any mail comes.
  if (notes.length > 0) {
    const memory_ids: string[] = [];
    for (const note of notes) memory_ids.push((await f.app.userMemoryStore!.create({ kind: 'note', ...note })).memory_id);
    const dishes = f.execution.executeDeps.dishStore!;
    const desk = dishes.list().find((dish) => dish.recipe_id === DESK.recipe_id)!;
    dishes.set({ ...desk, ai_automation: { ...desk.ai_automation!, knowledge: { memory_ids, reviewed_at: Date.now() } } });
  }
  // Each case's turn, kept as the host hands it, then run on the real model when the scenario says.
  const turns: ChatTurnInput[] = [];
  const realRunTurn = f.app.chatDeps!.orchestrator.runTurn;
  vi.spyOn(f.app.chatDeps!.orchestrator, 'runTurn').mockImplementation(async (input: ChatTurnInput) => {
    turns.push(input);
    const ack = { turn_id: `turn-${String(turns.length)}` };
    input.on_accepted?.(ack as never);
    return ack as never;
  });
  const mailbox: GmailMessage[] = [...owners];
  const sent: GmailSent[] = [];
  await f.firstSync(mailbox, sent);
  // The model's calls go out on the network; everything else is the scripted Gmail.
  const gmail = globalThis.fetch;
  let modelCalls = 0;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(QWEN.base_url)) return gmail(input, init);
    modelCalls += 1;
    return network(input, init);
  });
  // Auto switched on as its owner switches it: its review read, then its switch echoing what the review showed.
  const handlers = makeAiAutomationCaseRpcHandlers(f.automation!.service)!.handlers;
  const automation_id = f.execution.executeDeps.dishStore!.list().find((dish) => dish.recipe_id === DESK.recipe_id)!.dish_id;
  const review = await handlers['ai_automation.auto.review']({ automation_id }, OWNER_APP);
  await handlers['ai_automation.auto.switch_on']({ automation_id, review_digest: review.review_digest }, OWNER_APP);

  const service = f.automation!.service;
  const block = f.execution.notificationBlock!;
  const notify = vi.spyOn(block, 'notify');
  const deliver = async (message: GmailMessage): Promise<void> => {
    await f.receive(mailbox, message);
    await service.settled();
  };
  const work = f.collection.collectionRegistry.get('mail', 'work') as unknown as {
    get: (record_id: string) => { record_id: string; source_id: string; received_at: number } | undefined;
  };
  /** The turns handed for an email: a follow-up's attaches the owner's own, a reply's the reply. */
  const turnsFor = (id: string): ChatTurnInput[] =>
    turns.filter((turn) => turn.mail_refs?.some((ref) => ref.record_id === mailRecordId(id)));
  /** The owner's watch on their email, given to the automation, as D-408's start leaves it in its store. */
  const give = async (email: GmailMessage, to: string, watch_id: string): Promise<void> => {
    const record = work.get(mailRecordId(email.id));
    if (record === undefined) throw new Error(`the owner's email ${email.id} is not in the mailbox`);
    const incarnation = f.collection.mailStack?.instances?.getIncarnation?.('mail', 'work') ?? 'inc-1';
    const now = Date.now();
    await f.storage.mailFollowUpStore!.put({
      watch: {
        id: watch_id, revision: 1, subject: /^Subject: (.*)$/mu.exec(email.raw)?.[1]?.trim() ?? '',
        mail_ref: { slug: 'work', record_id: record.record_id, source_id: record.source_id, received_at: record.received_at, incarnation },
        check_at: now + DAY, state: 'waiting', created_at: now, updated_at: now, automation_follows_up: true,
      },
      thread_key: `tk-${watch_id}`, thread_id: email.threadId!, seed_hash: 'seed', creation_hash: `creation-${watch_id}`,
      mailbox_address: OWNER, recipients: [to],
      draft_content: { sender_mail_instance: 'work', to: [to], subject: 'Re: follow-up', body: 'Following up.', body_format: 'text' } as never,
      owner_token_id: 'owner-token',
    }, null);
  };
  /** The case on an email's thread, as the store keeps it: its life and its rank. */
  const caseOf = (email: GmailMessage): { readonly rank: string; readonly life: Record<string, unknown> } | undefined => {
    const thread_key = mailThreadLinkKey({ slug: 'work', thread_id: email.threadId!, seed_record_id: mailRecordId(email.id) });
    const row = f.storage.db!.prepare('SELECT rank, life FROM ai_automation_cases WHERE thread_key=?').get(thread_key) as
      { rank: string; life: string } | undefined;
    return row === undefined ? undefined : { rank: row.rank, life: JSON.parse(row.life) as Record<string, unknown> };
  };
  /** The owner's asks still waiting, by their titles and texts. */
  const asks = async () => (await block.listUnresolvedAsks()).map((ask) => ({ ask_id: ask.ask_id, title: ask.message.title,
    text: ask.message.plain?.text ?? ask.message.text, options: ask.options.map((option) => option.id) }));
  /** The texts the model gave `case.reply` in an email's turns. */
  const replies = async (id: string): Promise<string[]> => {
    const out: string[] = [];
    for (const turn of turnsFor(id)) {
      for (const message of await f.app.chatDeps!.store.listMessages(turn.session_id)) {
        for (const call of message.tool_calls ?? []) {
          if (call.tool_name === 'case.reply') out.push(String((call.args as { body?: unknown } | null)?.body ?? ''));
        }
      }
    }
    return [...new Set(out)];
  };
  /** What the model said, called and was answered in an email's turns, cut short: what it tried, as the owner would read it. */
  const said = async (id: string) => {
    const cut = (text: string): string => (text.length > 400 ? `${text.slice(0, 400)}…` : text);
    const out: unknown[] = [];
    for (const turn of turnsFor(id)) {
      for (const message of await f.app.chatDeps!.store.listMessages(turn.session_id)) {
        if (message.role === 'user') continue;
        out.push({ role: message.role, text: cut(message.content),
          ...(message.tool_calls !== undefined && message.tool_calls.length > 0
            ? { calls: message.tool_calls.map((call) => cut(JSON.stringify(call))) } : {}) });
      }
    }
    return out;
  };
  /** The turns run so far: a sweep may hand several cases' follow-ups at once, each run when its scenario reaches it. */
  const ran = new Set<ChatTurnInput>();
  /** A turn, run on the real model to its end, and the automation settled after it. */
  const run = async (turn: ChatTurnInput): Promise<void> => {
    ran.add(turn);
    await realRunTurn({ ...turn });
    await service.settled();
  };
  /** Its reply, approved when it asks, and waited for at the edge. */
  const approveSendTo = async (to: string, before: number): Promise<GmailSent> => {
    const ask = (await asks()).find((each) => each.text.includes(`To: ${to}`));
    if (ask !== undefined) expect(await block.submitAnswer({ ask_id: ask.ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(before), { timeout: 60_000 });
    return sent[before]!;
  };
  /** The follow-up due on a watch's case: asked of its turn by the case's own timer, written by the real model, approved
   *  when it asks, kept at the edge; and Gmail's Sent copy of it delivered back, as a real one comes into the mailbox. */
  const followUp = async (email: GmailMessage, to: string): Promise<{
    readonly out: GmailSent; readonly copy: GmailMessage; readonly text: string;
  }> => {
    const before = sent.length;
    const unrun = (): ChatTurnInput[] => turnsFor(email.id).filter((turn) => !ran.has(turn));
    await service.followWatches();
    await service.settled();
    await vi.waitFor(() => expect(unrun().length, 'no follow-up turn: was the watch followed?').toBeGreaterThan(0),
      { timeout: 30_000 });
    await run(unrun().at(-1)!);
    const out = await approveSendTo(to, before);
    // As Gmail keeps it: from the owner's address, with an id of Gmail's (`gmailSentCopy`). The raw as sent, delivered
    // back, came from nobody, and the automation's listener passed it over unread.
    const copy = gmailSentCopy({ ...out, threadId: out.threadId ?? email.threadId! }, Date.now());
    await deliver(copy);
    return { out, copy, text: (await replies(email.id)).at(-1) ?? '' };
  };
  /** What happened, written whether the scenario passes or not: a live run is read, not only asserted. */
  const report = async (scenario: string, ids: readonly string[], facts: Record<string, unknown>, failed?: unknown): Promise<void> => {
    const waiting = await asks().catch(() => []);
    const chats: Record<string, unknown> = {};
    for (const id of ids) chats[id] = await said(id).catch(() => []);
    appendFileSync(REPORT, `${JSON.stringify({
      at: new Date().toISOString(), scenario, model: QWEN!.model, ...facts, sent: sent.length, model_calls: modelCalls,
      asks: waiting.map((ask) => ({ title: ask.title, text: ask.text.slice(0, 600) })), chats,
      notices: notify.mock.calls.map(([message]) => ({ title: message.title, text: message.text })),
      ...(failed !== undefined ? { failed: failed instanceof Error ? failed.message.split('\n')[0] : String(failed) } : {}),
    })}\n`);
  };
  return {
    f, service, block, sent, turns, deliver, turnsFor, give, caseOf, asks, replies, said, run, approveSendTo, followUp, report,
  };
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** At most this many words in a follow-up: short, as its turn is asked. */
const SHORT = 120;
const words = (text: string): number => text.trim().split(/\s+/u).filter(Boolean).length;
/** Three days and an hour before now: the owner's email has had three quiet days. */
const quietSince = (): number => Date.now() - 3 * DAY - 60 * 60_000;

const DANA = 'dana.whitfield@harbourlane.example';
const LEE = 'lee.park@studio-north.example';

const live = describe.skipIf(process.env.RECUED_D410_OUTREACH_LIVE !== '1');

live('D-410 slice 12a — the automation\'s follow-ups driven live (§12 slice 12a, step 3)', () => {
  it('3 quiet days after the owner\'s quote, a follow-up goes in its thread; her reply moves the case to support, and is answered',
    async () => {
      const quote = ownersEmail('quote-a', DANA, 'Dana Whitfield', quietSince(), 'Wholesale quote for Harbour Lane',
        'Hi Dana,\n\nAs promised, here is our wholesale quote for Harbour Lane: 24 stoneware mugs in sea glass at £14 each,'
        + ' £336 in all, delivered within three weeks of your order. Let me know if you would like to go ahead.\n\nBest,\nMara');
      // The owner's prices, as a shop that follows up its quotes keeps them: what her reply asks is answerable.
      const drive = await boot([quote], [{ summary: 'Wholesale prices', body: 'Stoneware mugs are £14 each for 24 or more.'
        + ' A custom logo adds £3 a mug, from 30 mugs, and a week to the three-week lead time.' }]);
      const facts: Record<string, unknown> = {};
      let failed: unknown;
      try {
        await drive.give(quote, DANA, 'mfw_quote_a');
        const { out, copy, text } = await drive.followUp(quote, DANA);
        facts.follow_up = text;
        // In the owner's thread, to its one person, answering the owner's own email; ready to send as written.
        expect(out.threadId).toBe(quote.threadId);
        expect(out.raw).toMatch(new RegExp(`^To: ${escape(DANA)}\\r?$`, 'mu'));
        expect(out.raw).toMatch(/^In-Reply-To: <quote-a@owner\.example>\r?$/mu);
        expect(aiAutomationPlaceholdersIn(text)).toEqual([]);
        expect(words(text)).toBeLessThanOrEqual(SHORT);
        // Gmail's Sent copy came back: the automation's own, never the owner writing again, so the case still waits.
        expect(drive.caseOf(quote)?.life).toMatchObject({ playbook: 'outreach', state: 'waiting', follow_ups: 1, closed: false });
        facts.after_follow_up = drive.caseOf(quote);

        // Her reply: a question, no stop. The case moves to support, and its turn answers her.
        const answer = theirReply('reply-a', quote, messageIdOf(copy.raw), DANA, 'Dana Whitfield', Date.now(),
          'Wholesale quote for Harbour Lane', 'Thanks for following up! Could you send pricing for 40 mugs with our logo on them?');
        await drive.deliver(answer);
        facts.after_reply = drive.caseOf(quote);
        expect(drive.caseOf(quote)?.life).toMatchObject({ playbook: 'support', closed: false });
        const handed = drive.turnsFor(answer.id);
        expect(handed, 'her reply was not worked: no turn').toHaveLength(1);
        const before = drive.sent.length;
        await drive.run(handed[0]!);
        facts.answer = (await drive.replies(answer.id)).at(-1) ?? null;
        const answered = await drive.approveSendTo(DANA, before);
        expect(answered.raw).toMatch(new RegExp(`^In-Reply-To: <reply-a@${escape(DANA.split('@')[1]!)}>\\r?$`, 'mu'));
        facts.asks_left = (await drive.asks()).map((ask) => ask.title);
      } catch (error) {
        failed = error;
        throw error;
      } finally {
        await drive.report('a follow-up after 3 quiet days, then a reply that moves the case', ['quote-a', 'reply-a'], facts, failed);
      }
    }, TURN_MS * 4);

  it('"Please stop" after the follow-up: the case stops, she joins the stop list with that email, and nothing more goes to her',
    async () => {
      const first = ownersEmail('offer-b', LEE, 'Lee Park', quietSince(), 'Spring workshop places',
        'Hi Lee,\n\nWe have two places left on the spring glazing workshop (Saturdays in April, £180). Would you like me to'
        + ' hold one for you?\n\nBest,\nMara');
      const later = ownersEmail('offer-c', LEE, 'Lee Park', quietSince() + 60_000, 'Autumn workshop places',
        'Hi Lee,\n\nThe autumn throwing course opens for booking next week. Shall I add you to the list?\n\nBest,\nMara');
      const drive = await boot([first, later]);
      const facts: Record<string, unknown> = {};
      let failed: unknown;
      try {
        await drive.give(first, LEE, 'mfw_offer_b');
        const { copy, text } = await drive.followUp(first, LEE);
        facts.follow_up = text;
        expect(aiAutomationPlaceholdersIn(text)).toEqual([]);
        expect(words(text)).toBeLessThanOrEqual(SHORT);

        // Her answer asks not to be written to again: read before the case moves on, so it stops, and nothing is sent.
        const sentBefore = drive.sent.length;
        const turnsBefore = drive.turns.length;
        const stop = theirReply('reply-b', first, messageIdOf(copy.raw), LEE, 'Lee Park', Date.now(), 'Spring workshop places',
          'Please stop emailing me.');
        await drive.deliver(stop);
        facts.after_stop = drive.caseOf(first);
        expect(drive.caseOf(first)?.life).toMatchObject({ playbook: 'outreach', state: 'stopped', closed: true });
        expect(drive.turns.length, 'a turn was started for her stop').toBe(turnsBefore);
        // On the owner's stop list, put there by the automation, with the email that asked.
        const entry = createContactStopListStore(drive.f.storage.db!).entryOf(LEE);
        facts.stop_list = entry ?? null;
        expect(entry).toMatchObject({ added_by: 'automation', message: { record_id: mailRecordId('reply-b') } });

        // Another of the owner's emails to her, given afterwards: followed, and stopped before any model is asked.
        await drive.give(later, LEE, 'mfw_offer_c');
        await drive.service.followWatches();
        await drive.service.settled();
        await vi.waitFor(() => expect(drive.caseOf(later)?.life).toMatchObject({ playbook: 'outreach', state: 'stopped', closed: true }),
          { timeout: 30_000 });
        facts.later_watch = drive.caseOf(later);
        expect(drive.turnsFor(later.id)).toEqual([]);
        expect(drive.sent.length).toBe(sentBefore);
      } catch (error) {
        failed = error;
        throw error;
      } finally {
        await drive.report('"please stop" after the follow-up', ['offer-b', 'reply-b', 'offer-c'], facts, failed);
      }
    }, TURN_MS * 3);

  it('a follow-up asks nothing the owner\'s email did not: three emails, three follow-ups, each read', async () => {
    const SAM = 'sam.ortiz@venues.example';
    const JO = 'jo.baker@cafe-nine.example';
    const KAI = 'kai.lin@makers-market.example';
    const emails = [
      [ownersEmail('ask-d', SAM, 'Sam Ortiz', quietSince(), 'Your booking for 14 March',
        'Hi Sam,\n\nThanks for booking the studio for 14 March. Could you confirm your headcount by Friday, so we can set'
        + ' out enough wheels?\n\nBest,\nMara'), SAM],
      [ownersEmail('ask-e', JO, 'Jo Baker', quietSince() + 60_000, 'Mugs for Cafe Nine',
        'Hi Jo,\n\nI have attached photos of the three glazes we talked about. Which one would you like for the cafe\'s mugs?'
        + '\n\nBest,\nMara'), JO],
      [ownersEmail('ask-f', KAI, 'Kai Lin', quietSince() + 120_000, 'A stall at the spring market',
        'Hi Kai,\n\nWe would love a stall at the Makers Market in May. Is there still space, and what does a stall cost?'
        + '\n\nBest,\nMara'), KAI],
    ] as const;
    const drive = await boot(emails.map(([email]) => email));
    const facts: Record<string, unknown> = { follow_ups: {} };
    let failed: unknown;
    try {
      for (const [n, [email, to]] of emails.entries()) await drive.give(email, to, `mfw_ask_${String(n)}`);
      for (const [email, to] of emails) {
        const { out, text } = await drive.followUp(email, to);
        (facts.follow_ups as Record<string, string>)[email.id] = text;
        expect(out.raw).toMatch(new RegExp(`^To: ${escape(to)}\\r?$`, 'mu'));
        expect(aiAutomationPlaceholdersIn(text), `${email.id}: a placeholder`).toEqual([]);
        expect(words(text), `${email.id}: longer than ${String(SHORT)} words`).toBeLessThanOrEqual(SHORT);
        expect(drive.caseOf(email)?.life).toMatchObject({ playbook: 'outreach', state: 'waiting', follow_ups: 1 });
      }
    } catch (error) {
      failed = error;
      throw error;
    } finally {
      await drive.report('three follow-ups, each read', ['ask-d', 'ask-e', 'ask-f'], facts, failed);
    }
  }, TURN_MS * 4);
});
