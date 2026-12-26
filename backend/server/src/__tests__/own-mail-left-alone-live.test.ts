/** The recipes for email that comes in, on the composed server: each handles that, and leaves the owner's own alone.
 *
 *  They start on every email a mailbox stores, and an email the owner sends, or is still writing, is stored like any
 *  other. "Triage inbox" had the AI read each, and told the owner of their own email when it read as urgent. "Extract
 *  tasks from mail" asked the owner to add a task for what they had asked of somebody else and, since it reads the
 *  whole conversation, a second task for a request each time they answered it; always allowed, it added them unasked.
 *
 *  ⛔ Whose an email is rests on the mailbox's record (`mailDirectionFields`), never on its sender line alone: a
 *  stranger may write the owner's address there, and an email of theirs that nobody handled would go unseen. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerEvent } from '@recued/contracts';

import { createLLMConfigManager } from '../llm-config.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';
import { bootMailFactsServer, OWNER, senderPassed, type GmailMessage } from './helpers/mail-facts-live-server.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const TRIAGE = 'triage-inbox';
const TASKS = 'extract-tasks-from-mail';
const LLM_BASE_URL = 'https://llm.example.test/v1';
const CLIENT = 'client@customer.example';
/** The mail server that handed over an email from outside. */
const STRANGER = 'from mail.stranger.example by mx.google.com';

/** The server with one of them installed, and a model that answers `reads(what it was asked)`. */
const boot = async (recipe: typeof TRIAGE | typeof TASKS, reads: (asked: string) => Record<string, unknown>) => {
  const live = await bootMailFactsServer([], { installed: [foundationRecipe(recipe)] });
  const mailbox: GmailMessage[] = [];
  await live.firstSync(mailbox);

  createLLMConfigManager(live.storage.db!).upsertPoolEntry({
    id: 'free-1', type: 'api', provider: 'openai-compatible', model: 'test-model', api_key: 'k',
    base_url: LLM_BASE_URL, speed: 'fast', supports_json: true, enabled: true,
  });
  let asked = 0;
  const gmail = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== `${LLM_BASE_URL}/chat/completions`) return gmail(input, init);
    asked += 1;
    return new Response(JSON.stringify({
      id: 'cmpl-1', object: 'chat.completion', model: 'test-model',
      choices: [{
        index: 0, finish_reason: 'stop',
        message: { role: 'assistant', content: JSON.stringify(reads(typeof init?.body === 'string' ? init.body : '')) },
      }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  const told: string[] = [];
  live.storage.eventBus.subscribe({}, { kinds: ['notification.notify'] }, (event: ServerEvent) => {
    if (event.kind === 'notification.notify') told.push(String(event.title));
  });
  const tasks = (): readonly string[] => live.work.listTasks().map((task) => task.title);

  /** An email the mailbox stores: how the run it started ended, how often that asked the AI, and what came of it. */
  const stores = async (id: string, email: {
    readonly from: string; readonly to: string; readonly labels: readonly string[]; readonly says: string;
    readonly thread?: string; readonly received?: string;
  }): Promise<{ ended: string | undefined; asked: number; told: readonly string[]; tasks: number }> => {
    const before = { asked, told: told.length, tasks: tasks().length, fired: new Set((await live.fired()).map((fire) => fire.run_id)) };
    await live.receive(mailbox, {
      id, at: Date.now(), labels: email.labels, ...(email.thread === undefined ? {} : { threadId: email.thread }),
      raw: [
        ...(email.received === undefined ? [] : [`Received: ${email.received}`]), ...senderPassed(email.from),
        `From: ${email.from}`, `To: ${email.to}`, `Subject: The contract, ${id}`, `Message-ID: <${id}@mail.example>`,
        `Date: ${new Date().toUTCString()}`, 'Content-Type: text/plain; charset=utf-8', '', email.says, '',
      ].join('\r\n'),
    });
    const [run, ...more] = (await live.fired()).filter((fire) => fire.recipe_id === recipe && !before.fired.has(fire.run_id));
    expect(more).toEqual([]);
    return { ended: run?.detail, asked: asked - before.asked, told: told.slice(before.told), tasks: tasks().length - before.tasks };
  };
  return { live, stores, tasks };
};

describe('"Triage inbox" and the owner\'s own email', () => {
  /** It finds every email urgent. */
  const urgent = () => ({ category: 'urgent_action', confidence: 0.95, reasoning: 'It wants an answer today.' });
  const says = 'Can you answer today?';

  it('sorts an email that came in and tells the owner of an urgent one, and leaves alone one they sent or are writing', async () => {
    const { live, stores } = await boot(TRIAGE, urgent);
    try {
      expect(await stores('came-in', { from: CLIENT, to: OWNER, labels: ['INBOX'], says }))
        .toEqual({ ended: 'completed', asked: 1, told: ['Urgent: The contract, came-in'], tasks: 0 });
      expect(await stores('sent', { from: OWNER, to: CLIENT, labels: ['SENT'], says }))
        .toEqual({ ended: 'completed', asked: 0, told: [], tasks: 0 });
      expect(await stores('draft', { from: OWNER, to: CLIENT, labels: ['DRAFT'], says }))
        .toEqual({ ended: 'completed', asked: 0, told: [], tasks: 0 });
      // Nothing it left alone counts toward stopping it: the next one that comes in is sorted.
      expect(await stores('came-in-later', { from: CLIENT, to: OWNER, labels: ['INBOX'], says }))
        .toEqual({ ended: 'completed', asked: 1, told: ['Urgent: The contract, came-in-later'], tasks: 0 });
    } finally {
      await live.close();
    }
  }, 60_000);

  it('⛔ sorts an email a stranger sent under the owner\'s address', async () => {
    const { live, stores } = await boot(TRIAGE, urgent);
    try {
      expect(await stores('faked', { from: OWNER, to: OWNER, labels: ['INBOX'], says, received: STRANGER }))
        .toEqual({ ended: 'completed', asked: 1, told: ['Urgent: The contract, faked'], tasks: 0 });
    } finally {
      await live.close();
    }
  }, 60_000);
});

describe('"Extract tasks from mail" and the owner\'s own email', () => {
  const REQUEST = 'Please send me the signed contract by Friday.';
  /** It finds a task wherever the request is written, in the email or in what the conversation held before it. */
  const reads = (asked: string) => (asked.includes('actionable_task')
    ? { category: asked.includes('send me the signed contract') ? 'actionable_task' : 'informational', confidence: 0.95, reasoning: 'As written.' }
    : { title: 'Send the signed contract', due_at_iso: null, priority: 'medium', delegated_assignee_email: null });

  it('makes a task of a request that came in, and none of the owner\'s answer to it, their own request or their draft', async () => {
    const { live, stores, tasks } = await boot(TASKS, reads);
    try {
      // The first asks, and the owner chooses "Always allow for this trigger": from here on, a task is made unasked.
      expect(await stores('request', { from: CLIENT, to: OWNER, labels: ['INBOX'], says: REQUEST, thread: 'deal' }))
        .toEqual({ ended: 'held', asked: 2, told: [], tasks: 0 });
      expect(await live.allowHeldForTrigger(TASKS)).toBe(1);
      expect(tasks()).toEqual(['Send the signed contract']);
      // The conversation still holds the request the owner is answering.
      expect(await stores('answer', { from: OWNER, to: CLIENT, labels: ['SENT'], says: 'Here it is.', thread: 'deal' }))
        .toEqual({ ended: 'completed', asked: 0, told: [], tasks: 0 });
      // What the owner asks of somebody else is that person's to do.
      expect(await stores('own-request', { from: OWNER, to: CLIENT, labels: ['SENT'], says: REQUEST }))
        .toEqual({ ended: 'completed', asked: 0, told: [], tasks: 0 });
      expect(await stores('draft', { from: OWNER, to: CLIENT, labels: ['DRAFT'], says: REQUEST }))
        .toEqual({ ended: 'completed', asked: 0, told: [], tasks: 0 });
      // The next request that comes in is a task again.
      expect(await stores('request-later', { from: CLIENT, to: OWNER, labels: ['INBOX'], says: REQUEST }))
        .toEqual({ ended: 'completed', asked: 2, told: [], tasks: 1 });
    } finally {
      await live.close();
    }
  }, 60_000);

  it('⛔ makes a task of a request a stranger sent under the owner\'s address', async () => {
    const { live, stores, tasks } = await boot(TASKS, reads);
    try {
      expect(await stores('faked', { from: OWNER, to: OWNER, labels: ['INBOX'], says: REQUEST, received: STRANGER }))
        .toEqual({ ended: 'held', asked: 2, told: [], tasks: 0 });
      expect(await live.approveHeld(TASKS)).toBe(1);
      expect(tasks()).toEqual(['Send the signed contract']);
    } finally {
      await live.close();
    }
  }, 60_000);
});
