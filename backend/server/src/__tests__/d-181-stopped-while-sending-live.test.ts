/** D-181 § 7c — the owner stops a run while an email of it is on its way, on a composed server. A Stop calls nothing back, so the
 *  run's page and the approval's receipt say what became of that email. Until 2026-12-29 both said "cancelled", also of one
 *  that had gone out. */
import type { RecipeDefinition } from '@recued/contracts';
import { describeCommitChange } from '@recued/gateway';
import { afterEach, expect, it, vi } from 'vitest';

import { handleExecute } from '../execute-handler.js';
import { handleExecutionGet } from '../execution-feed-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { arm, FROM_THE_APP, mailWithPdf, RECEIVED, withServer, type Live } from './helpers/file-recipes-server.js';
import type { GmailMessage, GmailSent } from './helpers/mail-facts-live-server.js';

/** A page that doesn't answer: `reading` holds who asks for it, and calling one ends that. */
const { reading } = vi.hoisted(() => ({ reading: [] as Array<(why: Error) => void> }));
vi.mock('../http-toolkit/public-fetch.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../http-toolkit/public-fetch.js')>(),
  publicFetch: () => new Promise((_resolve, reject) => { reading.push(reject); }),
}));
afterEach(() => { vi.unstubAllGlobals(); });

const send = { id: 'send', op: 'core.mail.send', args: { sender_mail_instance: 'work', to: '{{config.to}}', subject: 'A notice', body: 'Once only', body_format: 'text' } };
const recipe = (recipe_id: string, ...steps: object[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, steps, output: { render: [] },
  variables: { to: { label: 'To', type: 'text', default: 'ana@customer.example' },
    all: { label: 'All', type: 'array', default: ['ana@customer.example', 'ben@customer.example', 'cem@customer.example'] } },
  metadata: { name: recipe_id, description: 'test', author: 'recued-core', supported_platforms: [] },
}) as unknown as RecipeDefinition;
const many = { ...send, foreach: '{{config.all}}', args: { ...send.args, to: '{{item}}' } };
const end = { id: 'end', transform: 'template', template: 'done' };
const slowPage = { id: 'get', op: 'core.http.get', args: { address: 'https://slow.example.com/page' } };

type Answer = 'yes' | 'no' | 'lost';
const soon = <T>(look: () => T | Promise<T>) => vi.waitFor(look, { timeout: 15_000, interval: 10 });

/** Emails wait at Gmail: `next()` is the one that comes there next, once it is there, and `answer` is what Gmail says of it. */
const holdMail = () => {
  const gmail = globalThis.fetch;
  const waiting: Array<(how: Answer) => void> = [];
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    if (!String(args[0]).includes('/messages/send')) return gmail(...args);
    const how = await new Promise<Answer>((answer) => { waiting.push(answer); });
    if (how === 'no') return new Response(JSON.stringify({ error: { code: 400, message: 'Invalid To header' } }), { status: 400 });
    const response = await gmail(...args);
    if (how === 'lost') throw new TypeError('fetch failed');
    return response;
  });
  return { next: () => soon(() => { expect(waiting).toHaveLength(1); return waiting.shift()!; }) };
};

const stop = (live: Live, recipe_id: string): void => {
  const registry = live.execution.executeDeps.inFlightRegistry!;
  expect(registry.kill(registry.snapshot().entries.find((run) => run.recipe_id === recipe_id)!.run_id!)).toBe('killed');
};
/** What the owner sees of it: how the approval ended, the run's page, and what they are asked. */
const seen = async (live: Live, run_id: string, step = 'send') => {
  const { storage, execution: { executeDeps, notificationBlock } } = live;
  const { run } = await handleExecutionGet({ db: storage.db!, auditLog: storage.auditLog!, checkpointStore: storage.checkpointStore!,
    commitStore: storage.commitStore!, serverInstanceId: 'test',
    changeOf: (commit) => describeCommitChange(commit, (slug) => executeDeps.executorConfig.manifests.get(slug) ?? undefined) }, { run_id });
  const receipt = await executeDeps.gatedActionStore!.getBySubject(run_id, step);
  const asked = (await notificationBlock!.listOpenAsks()).filter(({ handler_kind }) => handler_kind === 'gateway.in_doubt').length;
  return { receipt: receipt && `${receipt.status}: ${receipt.status_message}`, observed: receipt?.observed,
    run: run.audit.status, last: run.gateway.last_change?.status, asked };
};

/** One email on its way: Gmail's answer, and before it the owner's Stop, or the end of the run's time. */
type Email = Answer | `stop, ${Answer}` | `late, ${Answer}`;
const WENT = 'succeeded: It went through. The run was stopped before it finished.';
const UNKNOWN = 'in_doubt: The run was stopped while this was on its way, and Recued cannot tell whether it went through. Check Logs before you try again.';
const CASES: Array<[id: string, emails: Email[], sent: number, run: string, last: string | undefined, counts: number[], receipt: string]> = [
  ['one', ['stop, yes'], 1, 'killed', 'succeeded', [1, 1, 0], WENT],
  ['one-refused', ['stop, no'], 0, 'killed', 'cancelled', [1, 0, 0], 'cancelled: It was cancelled in Recued before it finished.'],
  ['one-lost', ['stop, lost'], 1, 'killed', 'in_doubt', [1, 0, 0], UNKNOWN],
  // Approved before the recipe's own steps, where the engine does not tell how far it got.
  ['early', ['stop, yes'], 1, 'killed', 'succeeded', [1, 1, 0], WENT],
  // One yes for three emails.
  ['three', ['yes', 'stop, yes'], 2, 'killed', 'succeeded', [3, 2, 0], 'partial: 2 of 3 approved items are done. The run was stopped before it finished.'],
  ['three-all', ['yes', 'yes', 'stop, yes'], 3, 'killed', 'succeeded', [3, 3, 0], 'succeeded: All 3 approved items are done.'],
  ['three-lost', ['yes', 'stop, lost'], 2, 'killed', 'in_doubt', [3, 1, 0],
    'in_doubt: The run was stopped before it finished. Recued cannot tell whether 1 of 3 approved items went through. 1 is done. Check Logs before you try again.'],
  // Out of time instead of stopped. A lost answer is not counted as failed: the title of the owner's notice goes by that.
  ['one-overdue', ['late, yes'], 1, 'failed', 'succeeded', [1, 1, 0], WENT],
  ['one-overdue-lost', ['late, lost'], 1, 'failed', 'in_doubt', [1, 0, 0], 'failed: The connection to Gmail broke before it said whether this email went out.'],
  ['three-overdue', ['yes', 'late, yes'], 2, 'failed', 'succeeded', [3, 2, 0], 'partial: 2 of 3 approved items are done. The run was stopped before it finished.'],
  // Nobody stopped these. They said "The rest failed" of an email that may have gone out.
  ['three-unstopped', ['yes', 'lost', 'no'], 2, 'succeeded', undefined, [3, 1, 1],
    'partial: Recued cannot tell whether 1 of 3 approved items went through. 1 is done. Check Logs before you try again.'],
  ['list-of-one', ['lost'], 1, 'succeeded', undefined, [1, 0, 0], 'failed: Recued cannot tell whether the approved item went through. Check Logs before you try again.'],
];
const IDS = [...CASES.map(([id]) => id), 'later', 'later-overdue', 'silent', 'restart', 'server'];
const TIME_LIMIT = 3_210_000;
const recipeOf = (id: string): RecipeDefinition => {
  if (id === 'early') return { ...recipe(id, end), prefetch_steps: [{ id: 'send', ingredient: 'mail-send', input: send.args }] } as unknown as RecipeDefinition;
  const step = id === 'list-of-one' ? { ...many, foreach: ['ana@customer.example'] } : id.startsWith('three') ? many : send;
  const made = recipe(id, step, ...(id.startsWith('later') ? [slowPage] : []));
  return id.includes('overdue') ? { ...made, metadata: { ...made.metadata, budget_ms: TIME_LIMIT } } : made;
};

it('⛔ says of an approved email whether it went through, when its run is stopped', () => withServer(async (live) => {
  const { execution: { executeDeps, notificationBlock } } = live;
  const mailbox: GmailMessage[] = [], out: GmailSent[] = [];
  await live.firstSync(mailbox, out);
  for (const id of IDS) await arm(live, id, RECEIVED, {});
  await live.receive(mailbox, mailWithPdf('m1', Date.now() - 30_000));
  const gmail = holdMail();
  // `expire` ends the time of a run that has a limit. In a `hurry` the wait for an answer passes at once, and is counted.
  const timer = globalThis.setTimeout;
  let expire!: () => void, hurry = false, waited = 0;
  vi.stubGlobal('setTimeout', ((run: () => void, ms = 0, ...more: unknown[]) => {
    if (ms > TIME_LIMIT - 60_000 && ms <= TIME_LIMIT) expire = run;
    const now = hurry && ms === 50;
    if (now) waited += ms;
    return timer(run, now ? 0 : ms, ...more);
  }) as typeof setTimeout);
  /** The owner says yes; `during` is what happens while the run goes on. */
  const approve = async (id: string, during: () => Promise<void>) => {
    const [held] = await live.heldRuns(id);
    const before = out.length;
    await Promise.all([notificationBlock!.submitAnswer({ ask_id: held!.ask_id!, option: 'approve', via: 'ui' }), during()]);
    return { ...await seen(live, held!.run_id), sent: out.length - before, run_id: held!.run_id };
  };

  let asked = 0;
  for (const [id, emails, sent, run, last, [items, succeeded, failed], receipt] of CASES) {
    const since = performance.now();
    const ended = await approve(id, async () => {
      for (const email of emails) {
        const answer = await gmail.next();
        if (email.startsWith('stop')) stop(live, id);
        if (email.startsWith('late')) expire();
        answer(email.split(' ').at(-1) as Answer);
      }
    });
    // Nobody can tell what became of a lost one: the owner is asked, as for any email whose answer got lost.
    asked += emails.filter((email) => email.endsWith('lost')).length;
    expect({ id, ...ended }).toMatchObject({ id, sent, run, last, asked, receipt, observed: { items, succeeded, failed } });
    expect(performance.now() - since).toBeLessThan(5_000);
  }

  // It had gone out, and the run was reading a page.
  expect(await approve('later', async () => {
    (await gmail.next())('yes');
    await soon(() => expect(reading).toHaveLength(1));
    stop(live, 'later');
  })).toMatchObject({ sent: 1, run: 'killed', last: 'succeeded', receipt: 'succeeded: It went through.' });
  expect(await approve('later-overdue', async () => {
    (await gmail.next())('yes');
    await soon(() => expect(reading).toHaveLength(2));
    expire();
    reading[1]!(new Error('No answer.'));
  })).toMatchObject({ sent: 1, run: 'failed', last: 'succeeded', receipt: 'succeeded: It went through.' });

  // No answer within ten seconds, here cut short: the receipt says that, and the run's page what came later.
  let since = performance.now();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => since + waited);
  hurry = true;
  let late!: (how: Answer) => void;
  const silent = await approve('silent', async () => {
    late = await gmail.next();
    stop(live, 'silent');
  });
  hurry = false;
  clock.mockRestore();
  expect(waited).toBe(10_000);
  expect(silent).toMatchObject({ sent: 0, run: 'killed', last: 'pending', receipt: UNKNOWN });
  late('yes');
  await soon(async () => expect((await seen(live, silent.run_id)).last).toBe('succeeded'));

  // The server goes down as a stopped run waits for its answer. It waits no longer, since the server closes its files within
  // seconds; the owner's Stop stands, and no start takes the run up again.
  let looked = false, down = false, unanswered!: (how: Answer) => void;
  since = performance.now();
  expect(await approve('restart', async () => {
    unanswered = await gmail.next();
    executeDeps.isDraining = () => { looked = true; return down; };
    stop(live, 'restart');
    await soon(() => expect(looked).toBe(true));
    down = true;
  })).toMatchObject({ sent: 0, run: 'killed', last: 'pending', receipt: UNKNOWN });
  expect(performance.now() - since).toBeLessThan(5_000);
  unanswered('yes');
  expect(executeDeps.approvalRestartContinuations!.list()).toEqual([]);
  // Stopped by the server going down, it waits for nothing: that has its own rule (D-201 Slice 10N).
  executeDeps.isDraining = () => false;
  expect(await approve('server', async () => {
    const answer = await gmail.next();
    executeDeps.isDraining = () => true;
    stop(live, 'server');
    answer('yes');
  })).toMatchObject({ receipt: 'in_doubt: The server restarted while the approved action was running, so Recued cannot tell whether it went through. Check before trying it again.' });
}, IDS.map(recipeOf)), 90_000);

it('does not take the first approved email of a run for the second, stopped before it left', () => withServer(async (live) => {
  const { storage, execution: { notificationBlock } } = live;
  const mailbox: GmailMessage[] = [], out: GmailSent[] = [];
  await live.firstSync(mailbox, out);
  await arm(live, 'twice', RECEIVED, {});
  await live.receive(mailbox, mailWithPdf('m1', Date.now() - 30_000));
  const yes = async () => {
    const [held] = await live.heldRuns('twice');
    await notificationBlock!.submitAnswer({ ask_id: held!.ask_id!, option: 'approve', via: 'ui' });
    return held!.run_id;
  };
  // In one millisecond, for the clock alone does not tell them apart.
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  await yes();
  const { writePending } = storage.commitStore!;
  vi.spyOn(storage.commitStore!, 'writePending').mockImplementation(async (call) => {
    stop(live, 'twice');
    return writePending.call(storage.commitStore, call);
  });
  const run_id = await yes();
  vi.mocked(Date.now).mockRestore();
  expect(await seen(live, run_id)).toMatchObject({ run: 'killed', receipt: 'succeeded: It went through.' });
  expect((await seen(live, run_id, 'again')).receipt).toBe('cancelled: It was cancelled in Recued before it finished.');
  expect(out).toHaveLength(1);
}, [recipe('twice', send, { ...send, id: 'again', args: { ...send.args, to: 'ben@customer.example' } })]), 60_000);

it('says so on the page of a run nobody was asked about, too', () => withServer(async (live) => {
  const mailbox: GmailMessage[] = [], out: GmailSent[] = [];
  await live.firstSync(mailbox, out);
  await arm(live, 'yes', RECEIVED, {});
  await live.receive(mailbox, mailWithPdf('m1', Date.now() - 30_000));
  await live.allowHeldForTrigger('yes');
  const gmail = holdMail();
  const came = live.receive(mailbox, mailWithPdf('m2', Date.now() - 20_000));
  const answer = await gmail.next();
  const { run_id } = live.execution.executeDeps.inFlightRegistry!.snapshot().entries.find((run) => run.recipe_id === 'yes')!;
  stop(live, 'yes');
  await came;
  expect(await seen(live, run_id!)).toMatchObject({ receipt: null, run: 'killed', last: 'pending' });
  answer('yes');
  await soon(async () => expect((await seen(live, run_id!)).last).toBe('succeeded'));
  expect(out).toHaveLength(2);
}, [recipe('yes', send)]), 60_000);

const tag = { id: 'tag', ingredient: 'ai-classify', foreach: '{{config.all}}', input: { 'llm.data': '{{item}}', 'llm.categories': ['a', 'b'], 'llm.model_hint': 'fast' } };

it('says it of an approved email also when the daily limit on AI calls ends its run in a loop after it', () => withServer(async (live) => {
  const { execution: { executeDeps, notificationBlock }, storage } = live;
  const out: GmailSent[] = [];
  await live.firstSync([], out);
  const store = createScheduleStore(storage.db!);
  store.set({ schedule_id: 's1', recipe_id: 'limited', publisher_id: 'recued-core', cron_expression: '0 8 * * *', enabled: true, created_at: 0,
    last_run_at: null, next_run_at: null, last_status: null, last_error: null } as never);
  store.aiCalls!.setLimit('s1', 1, null);
  store.aiCalls!.bind('s1', 'limited')!('earlier today');
  executeDeps.scheduleAiCalls = store.aiCalls!;
  executeDeps.executorConfig.resolveLlmConfig = () => ({ slot_1: { provider: 'openai', model: 'gpt-fast', api_key: 'sesame-test', base_url: 'https://model.example.com' } });
  await handleExecute(executeDeps, { recipe_id: 'limited', trigger_source: 'schedule',
    execution_source: { channel: 'schedule', actor: 'system', schedule_id: 's1', source_recipe: 'limited' } } as never);
  const { run_id } = (await storage.auditLog!.listByRecipe('limited'))[0]!;
  const [ask] = await notificationBlock!.listOpenAsks();
  await notificationBlock!.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' });
  await soon(async () => expect(await seen(live, run_id)).toMatchObject({ run: 'failed', receipt: 'succeeded: It went through.' }));
  expect((await storage.auditLog!.get(run_id))!.errors![0]!.code).toBe('AI_SCHEDULE_CALL_LIMIT_REACHED');
  expect(out).toHaveLength(1);
}, [recipe('limited', send, tag, end)]), 60_000);

it('counts the one email of a trial, which asks for each', () => withServer(async (live) => {
  const { execution: { executeDeps, notificationBlock } } = live;
  await live.firstSync([], []);
  const gmail = holdMail();
  let run_id = '';
  await handleExecute(executeDeps, { recipe_id: 'some', config: {}, trigger_source: 'manual', execution_source: FROM_THE_APP },
    { trial: true, onRunMinted: (id) => { run_id = id; } });
  const approve = async () => {
    const [ask] = await soon(async () => { const asks = await notificationBlock!.listOpenAsks(); expect(asks).toHaveLength(1); return asks; });
    const answered = notificationBlock!.submitAnswer({ ask_id: ask!.ask_id, option: 'approve', via: 'ui' });
    return { answered, answer: await gmail.next() };
  };
  const first = await approve();
  first.answer('yes');
  await first.answered;
  const second = await approve();
  stop(live, 'some');
  second.answer('no');
  await second.answered;
  expect(await seen(live, run_id)).toMatchObject({ run: 'killed', receipt: 'cancelled: It was cancelled in Recued before it finished.' });
  expect((await executeDeps.gatedActionStore!.getBySubject(run_id, 'send'))!.observed).toEqual({ items: 1, succeeded: 0, failed: 0 });
}, [recipe('some', many)]), 60_000);
