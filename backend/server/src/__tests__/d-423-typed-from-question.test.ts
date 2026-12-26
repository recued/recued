/** D-423 P3b — the question names where a typed number came from, over a real run: a step held at the gateway, the Bridge a
 *  stub that describes the page and answers what is sent to it, the emails in a mailbox (`mail-typed-source.ts`), and the
 *  card drawn from what the app's pending asks say. And a pass for the site covers no sign-in code that has just come: only
 *  the pass for its sender's codes does. */
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  browserCodePassKey, isCheckpoint, type BridgeResult, type BrowserPassKey, type Checkpoint, type CollectionRecord, type Commit,
  type ExecutionSource, type RecipeDefinition,
} from '@recued/contracts';
import { createAuditLogStore, createCommitStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import type { AskHandlerRef, NotificationMessage } from '@recued/notification';
import { ASK_CARD_BROWSER_ATTR, ASK_CARD_OPTION_ATTR, ASK_CARD_STANDING_ATTR, ASK_CARD_TYPED_FROM_ATTR, renderAskCard, type AskCardOptions } from '@recued/ui-shared/approval-card';

import { processPagesRead } from '../bridges/pages-read.js';
import type { BridgeDispatcher, DispatchOutcome, DispatchRequest } from '../bridges/dispatcher.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { handlePendingAsks } from '../history-handler.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { createTypedOrigin } from '../mail-typed-source.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createContractOverlayResolver } from '../policy-contract-overlay.js';
import { createRecipeStore } from '../recipe-store.js';
import { stopAllowing } from '../stop-allowing.js';
import { createBrowserPassStore, type BrowserPassStore } from '../storage/browser-pass-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractScanFn, createContractStore } from '../storage/contract-store.js';
import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';
import { triggerPreapprovalRecipeSha256 } from '../trigger-preapproval-rpc.js';

const BANK = { page: '7:BANK', url: 'https://bank.example/sign-in', title: 'Sign in' };
const MAIL = { page: '8:MAIL', url: 'https://mail.example/inbox', title: 'Inbox' };
const SENDER = 'no-reply@bank.example';
const FIELD = { role: 'text box', label: 'Security code', protected: false };
/** An app by its contract. The pages an app has read are kept by it, in memory: a test that reads some has an app of its own. */
const app = (contract_id: string): ExecutionSource & { contract_id: string } =>
  ({ channel: 'mcp', actor: 'contracted_user', agent_id: 'agent-1', tool_call_id: 'tc-1', mcp_token_id: 'tok-1', contract_id });
const APP = app('k-app');
const SCHEDULE = { channel: 'schedule', actor: 'system', schedule_id: 'morning', cron: '0 9 * * *', source_recipe: 'browser-step' } as unknown as ExecutionSource;
const OWNER: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner-1', turn_id: 'turn-1' };
const siteOf = (contract_id: string): BrowserPassKey => ({ principal: { kind: 'ai_app', contract_id }, recipe: 'browser-step', site: 'https://bank.example' });
const SITE = siteOf('k-app');
const PASSCODE = 'Your security code is 482915. It expires in 10 minutes.';

const mail = (text = PASSCODE, over: Record<string, unknown> = {}, subject = 'Your security code'): CollectionRecord => ({
  record_id: 'm1', source_id: 's1', received_at: Date.now() - 60_000, modified_at: Date.now() - 60_000, size_bytes: 1, body_inline: text,
  hot_fields: { subject, from: SENDER, direction: 'inbound', sender_check: 'v1:pass', ...over },
});
const ok = (outputs: Record<string, unknown>): DispatchOutcome => ({ kind: 'completed', bridge_client_token_id: 'bridge-1', attempts: 1,
  result: { command_id: 'c', duration_ms: 3, bridge_version: '9.9.9', idempotency_key_seen: false, status: 'ok', outputs } as BridgeResult });

/** The Bridge: it describes every element as `field`, and answers a read of the webmail with the email open in it. */
const bridge = (field = FIELD) => async (request: DispatchRequest): Promise<DispatchOutcome> => {
  const on = request.args.page === MAIL.page ? MAIL : BANK;
  switch (request.action) {
    case 'describe': return ok({ ...on, ...field });
    case 'inspect': case 'reread': return ok({ ...on, truncated: false,
      html: on === MAIL ? '<p>Your security code is</p><p>482915</p><p>Dana Baker</p>' : '<input ref="e5">' });
    default: return ok({ ...on, written: 1, clicked: 1 });
  }
};

interface Setting { readonly mails?: readonly CollectionRecord[]; readonly passes?: BrowserPassStore; readonly source?: ExecutionSource; readonly field?: typeof FIELD; readonly deps?: Partial<ExecuteHandlerDeps> }
const recipeOf = (step: Record<string, unknown>): RecipeDefinition => ({
  recipe_id: 'browser-step', version: 1, ttl: 60, metadata: { name: 'Browser step', description: 'One step on a page.', author: 'test', supported_platforms: ['test'] },
  variables: {}, prefetch_steps: [],
  // A step that goes through a list of its own is handed it by a step before.
  steps: step.foreach === undefined ? [{ id: 'act', ...step }] : [{ id: 'list', transform: 'default', value: step.foreach }, { id: 'act', ...step, foreach: '{{step.list}}' }],
  output: { sidebar: [] },
} as unknown as RecipeDefinition);
const run = async (step: Record<string, unknown>, { mails = [mail()], passes = createBrowserPassStore(new Database(':memory:')), source = APP, field, deps: more }: Setting = {}) => {
  const recipe = recipeOf(step);
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(recipe);
  const manifests = createManifestRegistry('/nonexistent');
  for (const manifest of KERNEL_MANIFESTS) manifests.register(manifest);
  const contracts = createContractStore(new Database(':memory:'));
  const definitionStore = createContractDefinitionStore(contracts), grantEntryStore = createContractGrantEntryStore(contracts);
  const checkpoints: Checkpoint[] = [];
  const raised: Array<{ message: NotificationMessage; options: Array<{ id: string; label: string }>; handler: AskHandlerRef }> = [];
  const sent = vi.fn<BridgeDispatcher['dispatch']>(bridge(field));
  const activity = createInMemoryCollection<ActivityEntry>();
  const response = await handleExecute({
    recipeStore, baseVault: {}, instanceId: 'typed-from', browserPasses: passes,
    opAdmissionGate: createOpAdmissionGate({ grantEntryStore, definitionStore }),
    contractOverlay: createContractOverlayResolver({ definitionStore, grantEntryStore }),
    contractScan: createContractScanFn(contracts),
    executorConfig: { manifests, bridgeDispatcherRef: () => ({ dispatch: sent, cancel: vi.fn(), canResolve: vi.fn(() => false) }) },
    commitStore: createCommitStore(createInMemoryCollection<Commit>()),
    checkpointStore: { write: vi.fn(async (cp: Checkpoint) => { checkpoints.push(cp); }) } as unknown as ExecuteHandlerDeps['checkpointStore'],
    auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), activity),
    typedOrigin: createTypedOrigin({ mailboxes: () => [{ slug: 'main', list: () => [...mails] }], timeZone: () => 'UTC' }),
    preflightNotifier: { registerAskHandler: vi.fn(), notify: vi.fn(async () => undefined),
      ask: vi.fn(async (message: NotificationMessage, options: ReadonlyArray<{ id: string; label: string }>, handler: AskHandlerRef) => {
        raised.push({ message, options: [...options], handler });
        return { ask_id: 'ask-1' };
      }) } as unknown as ExecuteHandlerDeps['preflightNotifier'],
    ...more,
  }, source.channel === 'mcp' ? {
    recipe_id: 'browser-step', trigger_source: 'mcp', execution_source: source,
    contract_snapshot: { contract_id: source.contract_id, contract_version: 'v1', allowed_tools: ['dom-write', 'dom-act', 'dom-inspect'], approval_required: ['write', 'admin'], scope_restrictions: [], resolved_at: Date.now() } as never,
  } : { recipe_id: 'browser-step', trigger_source: source.channel === 'schedule' ? 'scheduled' : 'chat', execution_source: source } as Parameters<typeof handleExecute>[1]);
  const [question] = raised;
  return {
    response, passes, question, text: question?.message.text, context: checkpoints[0]?.preflight_context, checkpoint: checkpoints[0],
    asked: response.awaiting_approval === true, did: sent.mock.calls.map(([request]) => request).filter(({ action }) => !['describe', 'inspect', 'reread', 'list_tabs'].includes(action)),
  };
};
/** An element as the card's own tests draw it. */
interface El { tagName: string; className: string; textContent: string; hidden: boolean; attrs: Map<string, string>; children: El[] }
const page = (): Document => ({ activeElement: null, createElement: (tag: string) => {
  const el = { tagName: tag, className: '', textContent: '', value: '', title: '', id: '', type: '', disabled: false, hidden: false, attrs: new Map<string, string>(), children: [] as El[],
    setAttribute: (k: string, v: string) => { el.attrs.set(k, v); }, removeAttribute: (k: string) => { el.attrs.delete(k); }, getAttribute: (k: string) => el.attrs.get(k) ?? null,
    appendChild: (c: El) => { el.children.push(c); return c; }, addEventListener: () => {}, focus: () => {} };
  return el;
} }) as unknown as Document;
const withAttr = (el: El, attr: string): El[] => [...(el.attrs.has(attr) ? [el] : []), ...el.children.flatMap((c) => withAttr(c, attr))];
const words = (el: El | undefined): string[] => (el === undefined ? [] : [...(el.textContent !== '' ? [el.textContent] : []), ...el.children.flatMap(words)]);
/** The card the owner gets: the ask as `notification.pending_asks` gives it to the app. */
const cardOf = async ({ question }: Awaited<ReturnType<typeof run>>, options: AskCardOptions = {}): Promise<El> => {
  const { asks: [ask] } = await handlePendingAsks({ listOpenAsks: async () => [{
    ask_id: 'ask-1', message: question!.message, options: question!.options, handler_kind: question!.handler.kind,
    handler_payload: JSON.parse(JSON.stringify(question!.handler.payload)), status: 'open', created_at: 1_000, fanout_channels: [],
  }] } as never);
  return renderAskCard(page(), ask!, { onAnswer: () => {} }, options) as unknown as El;
};
const always = (key: BrowserPassKey, passes = createBrowserPassStore(new Database(':memory:'))) => {
  passes.mint({ key, host: new URL(key.site).host, kind: 'always', now: Date.now() });
  return passes;
};
const TYPE = (value: string) => ({ op: 'core.dom.write', args: { target: '*://*/*', page: BANK.page, ref: 'e5', value } });
const ACT = (steps: readonly unknown[], page: string | undefined = BANK.page) => ({ op: 'core.dom.act', args: { target: '*://*/*', ...(page !== undefined ? { page } : {}), steps } });
const CLOCK = '\\d\\d:\\d\\d';
/** What the email says around its code, the digits covered: what the yes is for (P3c). */
const SAYS = 'Your security code is •••. It expires in 10 minutes.';

describe('D-423 — the question says where a typed number came from', () => {
  it('names the email, and offers an answer for its sender’s codes here alone', async () => {
    const { asked, context, checkpoint, text } = await run(TYPE('482 915'));
    expect(asked).toBe(true);
    expect(context?.typed_from).toEqual({ sources: [{ words: expect.stringMatching(`^This number came by email (at|on .* at) ${CLOCK}: “Your security code”, from no-reply@bank.example.$`),
      email: { slug: 'main', record_id: 'm1' }, says: SAYS }], sign_in_code: true });
    expect(context?.browser_pass).toMatchObject({ key: { ...SITE, recipe: 'sign-in-codes', code_from: SENDER }, host: 'bank.example' });
    expect(isCheckpoint(checkpoint)).toBe(true);
    expect(text).toMatch(new RegExp(`this types into the text box “Security code”[\\s\\S]*\\nThis number came by email [^\\n]*${CLOCK}: “Your security code”, from no-reply@bank\\.example\\.`));
    expect(text).toContain('“Always allow codes from no-reply@bank.example here” lets this AI app type sign-in codes from this sender on bank.example without asking');
    expect(text).not.toMatch(/Always allow on|this session/);
  });

  it('one yes for one item of a list says it too, and a sign-in code has no standing answer there (2026-12-26)', async () => {
    const options = async (step: Record<string, unknown>) => {
      const { context, question } = await run(step, { source: OWNER, deps: { sessionGrantResolver: () => undefined } as never });
      return { from: context?.typed_from?.sources[0]?.email, code: context?.typed_from?.sign_in_code, options: question?.options.map(({ id }) => id) };
    };
    expect(await options({ ...TYPE('{{item}}'), foreach: ['482 915'] })).toEqual({ from: { slug: 'main', record_id: 'm1' }, code: true, options: ['approve', 'deny'] });
    expect(await options({ ...TYPE('{{item}}'), foreach: ['Dana Baker'] })).toEqual({ options: ['approve', 'allow_kind', 'deny'] });
  });

  it('nor has a scheduled prompt’s step that puts a file into a page, in a list as outside one', async () => {
    const source = { ...SCHEDULE, prompt_schedule: { schedule_id: 'morning', occurrence_id: 'today', prompt_sha256: 'a'.repeat(64) } } as unknown as ExecutionSource;
    const offers = async (step: Record<string, unknown>) => (await run(step, { source, deps: { triggerPreapprovals: createTriggerPreapprovalStore(new Database(':memory:')), triggerPreapprovalGranter: {} } as never }))
      .question?.options.map(({ id }) => id);
    const click = ACT([{ do: 'click', ref: '{{item}}' }]), upload = ACT([{ do: 'upload', ref: '{{item}}', file: `file:${'b'.repeat(32)}` }]);
    expect(await offers({ ...click, foreach: ['e5'] })).toEqual(['approve', 'allow_trigger', 'deny']);
    expect(await offers({ ...upload, foreach: ['e5'] })).toEqual(['approve', 'deny']);
  });

  /** The app has read the email in its webmail, which Recued does not store. */
  const readsWebmail = (contract_id: string) => {
    processPagesRead.readAs(`run-mail-${contract_id}`, `app:${contract_id}`);
    processPagesRead.record(`run-mail-${contract_id}`, { url: MAIL.url, title: MAIL.title, html: `<p>${PASSCODE}</p>` });
    return app(contract_id);
  };

  it('the card says it above the values, opens the email, and offers and explains the one standing answer', async () => {
    const asked = await run(TYPE('482915'));
    const card = await cardOf(asked, { showSessionGrantTerms: true, emailHref: ({ slug, record_id }) => `#data/mail/${slug}/${record_id}` });
    const [from] = withAttr(card, ASK_CARD_TYPED_FROM_ATTR);
    expect(words(from)).toEqual([expect.stringMatching(/^This number came by email .*: “Your security code”, from no-reply@bank\.example\.$/), 'Open the email', `The email says: “${SAYS}”`]);
    expect(withAttr(from!, 'href').map((link) => link.attrs.get('href'))).toEqual(['#data/mail/main/m1']);
    expect(withAttr(card, ASK_CARD_OPTION_ATTR).map((option) => option.textContent)).toEqual(['Approve', 'Always allow codes from no-reply@bank.example here', 'Deny']);
    expect(words(withAttr(card, ASK_CARD_STANDING_ATTR)[0])).toEqual([expect.stringContaining('type sign-in codes from this sender on bank.example without asking, until you end it under Contracts.')]);
    // A host with no page for it names the email, and so does one that hands the card anything but a page of its own.
    for (const options of [{}, { emailHref: () => 'https://elsewhere.example/' }]) {
      expect(words(withAttr(await cardOf(asked, options), ASK_CARD_TYPED_FROM_ATTR)[0])).toEqual([expect.stringMatching(/^This number came by email /), `The email says: “${SAYS}”`]);
    }
    expect(withAttr(await cardOf(await run(TYPE('Dana Baker'))), ASK_CARD_TYPED_FROM_ATTR)).toEqual([]);
  });

  it('the card lists what a sequence does, and the email beside it', async () => {
    const asked = await run(ACT([{ do: 'type', ref: 'e5', value: '482915' }, { do: 'click', ref: 'e6' }]), { passes: always(SITE) });
    const card = await cardOf(asked);
    expect(words(withAttr(card, ASK_CARD_BROWSER_ATTR)[0])).toEqual([
      'On “Sign in” (bank.example), this does 2 steps in your browser, in order:\n1. Types into the text box “Security code”:\n"482915"\n'
      + '2. Clicks the text box “Security code”.\nA click or a sent form cannot be undone. It stops at the first step that does not work.',
    ]);
    expect(words(withAttr(card, ASK_CARD_TYPED_FROM_ATTR)[0])).toEqual([expect.stringMatching(/^The number in step 1 came by email /), `The email says: “${SAYS}”`,
      'You let this run here without asking. A sign-in code that has just come asks all the same.']);
  });

  it('a surface that keeps the text alone, the browser’s side panel, says the same: what is typed, where, and the email', async () => {
    const { question } = await run(TYPE('482915'), { passes: always(SITE) });
    const card = renderAskCard(page(), { ask_id: 'ask-1', title: question!.message.title!, text: question!.message.text, options: question!.options }, { onAnswer: () => {} }) as unknown as El;
    expect(words(withAttr(card, ASK_CARD_BROWSER_ATTR)[0])).toEqual([expect.stringMatching(new RegExp('^On “Sign in” \\(bank\\.example\\), this types into the text box “Security code”\\. The text:\\n"482915"\\n'
      + 'This number came by email [^\\n]*: “Your security code”, from no-reply@bank\\.example\\.\\nThe email says: “Your security code is •••\\. It expires in 10 minutes\\.”\\nYou let this run here without asking\\. A sign-in code that has just come asks all the same\\.$'))]);
    expect(withAttr(card, ASK_CARD_TYPED_FROM_ATTR)).toEqual([]);
  });

  it('a page the same app has read, its webmail say; what another has read says nothing', async () => {
    const { context, text } = await run(TYPE('482915'), { mails: [], source: readsWebmail('k-webmail') });
    expect(context?.typed_from).toEqual({ sources: [{ words: expect.stringMatching(`^This number was on a page this app read (at|on .* at) ${CLOCK}: “Inbox” \\(mail\\.example\\)\\.$`) }], sign_in_code: true });
    expect(context?.browser_pass).toBeUndefined();
    expect(text).not.toContain('Always allow');
    for (const source of [APP, OWNER]) expect((await run(TYPE('482915'), { mails: [], source })).context).not.toHaveProperty('typed_from');
    // Nor is it typed unasked on a site this app may always type into.
    expect((await run(TYPE('482915'), { mails: [], source: app('k-webmail'), passes: always(siteOf('k-webmail')) })).asked).toBe(true);
    expect((await run(TYPE('Hello'), { mails: [], source: app('k-webmail'), passes: always(siteOf('k-webmail')) })).asked).toBe(false);
  });

  it('an ordinary text and an order number: asked as before, the number’s email named', async () => {
    const plain = await run(TYPE('Dana Baker'));
    expect(plain.context).not.toHaveProperty('typed_from');
    expect(plain.context?.browser_pass?.key).toEqual(SITE);
    const order = await run(TYPE('48291577'), { mails: [mail('Order number 48291577 is on its way.', {}, 'Your order')] });
    expect(order.context?.typed_from).toEqual({ sources: [{ words: expect.stringContaining(': “Your order”, from '), email: { slug: 'main', record_id: 'm1' } }] });
    expect(order.context?.browser_pass?.key).toEqual(SITE);
  });

  it('a sender nobody confirmed: said, and no "always"', async () => {
    const { context, text } = await run(TYPE('482915'), { mails: [mail(PASSCODE, { sender_check: 'v1:unknown' })] });
    expect(text).toContain('from no-reply@bank.example. Recued could not confirm the sender.');
    expect(context?.browser_pass).toBeUndefined();
  });

  it('never the number itself, where the field hides it and the subject holds it', async () => {
    const { text } = await run(TYPE('482915'), { mails: [mail(PASSCODE, {}, '482915 is your security code')], field: { ...FIELD, protected: true } });
    expect(text).toContain('“••• is your security code”');
    expect(text).not.toMatch(/482\s?915/);
  });

  it('asks as before when the mailbox cannot be read', async () => {
    const { asked, context } = await run(TYPE('482915'), { deps: { typedOrigin: async () => { throw new Error('locked'); } } });
    expect(asked).toBe(true);
    expect(context).not.toHaveProperty('typed_from');
    expect(context?.browser_pass?.key).toEqual(SITE);
  });
});

describe('D-423 — a pass for the site covers no sign-in code that has just come', () => {
  it('any other text runs there; the code asks, and says why', async () => {
    const passes = always(SITE);
    const order = await run(TYPE('48291577'), { passes, mails: [mail('Order number 48291577 is on its way.', {}, 'Your order')] });
    expect([order.asked, order.response.success, order.did.length]).toEqual([false, true, 1]);
    const code = await run(TYPE('482915'), { passes });
    expect([code.asked, code.did.length]).toEqual([true, 0]);
    expect(code.text).toContain('You let this run here without asking. A sign-in code that has just come asks all the same.');
    // The site's pass still stands, one use counted.
    expect(passes.listPasses(Date.now()).map(({ key, uses }) => [key.recipe, uses])).toEqual([['browser-step', 1]]);
  });

  it('nor does "this session"', async () => {
    const passes = createBrowserPassStore(new Database(':memory:'));
    passes.mint({ key: SITE, host: 'bank.example', kind: 'session', channel_session_id: 'mcp:tok-1', now: Date.now() });
    expect((await run(TYPE('Hello'), { passes })).asked).toBe(false);
    expect((await run(TYPE('482915'), { passes })).asked).toBe(true);
  });

  it('after "Always allow codes from …" the code is typed without a question, there and from them alone', async () => {
    const first = await run(TYPE('482915'));
    first.passes.grantForDecision({ approval_ref: JSON.stringify(['preflight', 'run-1', 'held-1']), offer: first.context!.browser_pass!, kind: 'always', now: Date.now() });
    const { passes } = first;
    const second = await run(TYPE('482915'), { passes });
    expect([second.asked, second.response.success, second.did.map(({ action }) => action)]).toEqual([false, true, ['fill']]);
    expect((await run(TYPE('482915'), { passes, mails: [mail(PASSCODE, { from: 'codes@other.example' })] })).asked).toBe(true);
    expect((await run(TYPE('482915'), { passes, mails: [mail(PASSCODE, { sender_check: 'v1:fail' })] })).asked).toBe(true);
    expect((await run(TYPE('Hello'), { passes })).asked).toBe(true);
    // The owner's own chat is asked for itself, and "Stop allowing" ends it for this app.
    expect((await run(TYPE('482915'), { passes, source: OWNER })).asked).toBe(true);
    expect(stopAllowing({ browserPasses: passes }, { caller: { kind: 'ai_app', contract_id: 'k-app' }, recipe_id: 'browser-step', by: 'owner_app' }).site_passes).toBe(1);
    expect((await run(TYPE('482915'), { passes })).asked).toBe(true);
  });

  it('a sequence needs the site’s pass for the rest of it', async () => {
    const steps = ACT([{ do: 'type', ref: 'e5', value: '482915' }, { do: 'click', ref: 'e6' }]);
    const codes = always(browserCodePassKey(SITE, SENDER));
    const alone = await run(steps, { passes: codes });
    expect(alone.asked).toBe(true);
    // The email is still named, and the answer offered is the one that is missing: the site's.
    expect(alone.context?.typed_from).toEqual({ sources: [expect.objectContaining({ words: expect.stringContaining('The number in step 1 came by email') })] });
    expect(alone.context?.browser_pass?.key).toEqual(SITE);
    expect(alone.text).toContain('Always allow on bank.example');
    expect((await run(steps, { passes: always(SITE) })).asked).toBe(true);
    const both = await run(steps, { passes: always(SITE, codes) });
    expect([both.asked, both.response.success]).toEqual([false, true]);
  });

  it('a code a sequence picks up on its way is not typed: the app is told how the owner is asked', async () => {
    // The email as its webmail shows it, a line each: "Your security code is", the code, who it is for.
    const picked = (line: number) => ACT([
      { do: 'read', page: MAIL.page, as: 'inbox' }, { do: 'type', page: BANK.page, ref: 'e5', value_from: '$inbox', value_path: [line, 'text'] },
    ], '');
    const setting = { mails: [], source: app('k-sequence'), passes: always(siteOf('k-sequence')) };
    const other = await run(picked(2), setting);
    expect([other.asked, other.response.success, other.did.map(({ action, args }) => [action, args.value])], JSON.stringify(other.response.errors)).toEqual([false, true, [['fill', 'Dana Baker']]]);
    const code = await run(picked(1), setting);
    expect([code.asked, code.response.success, code.did]).toEqual([false, false, []]);
    expect(code.response.errors?.[0]).toMatchObject({ code: 'NOT_AUTHORIZED', message: expect.stringMatching(/step 2.*: the text it takes from an earlier result is a sign-in code .* Type it in a call of its own/) });
    expect(JSON.stringify(code.response)).not.toContain('482915 ');
  });

  it('nor does "Always, for this recipe", which the app was given before the code came', async () => {
    const approved = (step: Record<string, unknown>, more: Setting = {}): Setting => {
      const store = createTriggerPreapprovalStore(new Database(':memory:'));
      store.grantCaller({ caller: { kind: 'ai_app', contract_id: (more.source as { contract_id?: string } | undefined)?.contract_id ?? 'k-app' }, recipe_id: 'browser-step',
        recipe_sha256: triggerPreapprovalRecipeSha256(recipeOf(step)), now: Date.now() });
      return { ...more, deps: { triggerPreapprovals: store } };
    };
    const name = await run(TYPE('Dana Baker'), approved(TYPE('Dana Baker')));
    expect([name.asked, name.did.length], JSON.stringify(name.response.errors)).toEqual([false, 1]);
    const steps = ACT([{ do: 'type', ref: 'e5', value: '482915' }, { do: 'click', ref: 'e6' }]);
    for (const step of [TYPE('482915'), steps]) {
      const code = await run(step, approved(step));
      expect([code.asked, code.did.length]).toEqual([true, 0]);
      expect(code.text).toContain('You let this recipe run without asking. A sign-in code that has just come asks all the same.');
      expect(code.context?.browser_pass?.key).toEqual(browserCodePassKey(SITE, SENDER));
      const allowed = await run(step, approved(step, { passes: always(browserCodePassKey(SITE, SENDER)) }));
      expect([allowed.asked, allowed.response.success]).toEqual([false, true]);
    }
    // A code it finds on its way is not typed either.
    const picked = ACT([{ do: 'read', page: MAIL.page, as: 'inbox' }, { do: 'type', page: BANK.page, ref: 'e5', value_from: '$inbox', value_path: [1, 'text'] }], '');
    const code = await run(picked, approved(picked, { mails: [], source: app('k-always') }));
    expect([code.asked, code.did]).toEqual([false, []]);
    expect(code.response.errors?.[0]).toMatchObject({ code: 'NOT_AUTHORIZED' });
  });

  it('what a schedule may do unattended stays as the owner set it up', async () => {
    const step = TYPE('482915');
    const store = createTriggerPreapprovalStore(new Database(':memory:'));
    store.grant({ trigger: { kind: 'schedule', schedule_id: 'morning' }, recipe_id: 'browser-step', recipe_sha256: triggerPreapprovalRecipeSha256(recipeOf(step)), writes: ['dom-write'], max_per_run: 1, now: Date.now() });
    const typed = await run(step, { source: SCHEDULE, deps: { triggerPreapprovals: store } });
    expect([typed.asked, typed.did.length], JSON.stringify(typed.response.errors)).toEqual([false, 1]);
  });

  it('the owner’s own switch for a chat lets everything through, as it says', async () => {
    const passes = createBrowserPassStore(new Database(':memory:'));
    passes.startRequestPass('chat:chat-1', Date.now());
    expect((await run(TYPE('482915'), { passes, source: OWNER })).asked).toBe(false);
  });
});
