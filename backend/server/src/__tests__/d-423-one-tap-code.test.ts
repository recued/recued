/** D-423 P3c — the sign-in code a browser step waits for, offered from the email it came in: which code, on which page
 *  (`mail-code-offer.ts`); the question that types it at a tap (`bridges/browser-secrets.ts`); and, over a real run, the one
 *  question for a held sequence whose yes types it too. The digits stand in the owner's card alone. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_SECRET_ALWAYS_OPTION, BROWSER_SECRET_ASK_KIND, BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_OTHER_CODE_LINE, BROWSER_SECRET_STOP_OPTION, browserCodePassKey,
  type BridgeResult, type Checkpoint, type CollectionRecord, type Commit, type ContractSnapshot, type ExecutionSource, type RecipeDefinition,
} from '@recued/contracts';
import { registerPreflightHandler } from '@recued/gateway';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel, type NotificationSettings, type PendingAsk,
} from '@recued/notification';
import { createAuditLogStore, createCommitStore, createInMemoryCollection, type ActivityEntry, type AuditEntry, type CheckpointStore } from '@recued/storage';

import { browserSecrets, createBrowserSecrets, type BrowserSecretNotifier, type BrowserSecretRequest } from '../bridges/browser-secrets.js';
import type { DispatchOutcome, DispatchRequest } from '../bridges/dispatcher.js';
import type { Collection } from '../collections/types.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { handlePendingAsks } from '../history-handler.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { codeStepOf, createEmailedCodes, type EmailedCodesDeps } from '../mail-code-offer.js';
import { createTypedOrigin, saysAroundCode } from '../mail-typed-source.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createContractOverlayResolver } from '../policy-contract-overlay.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';
import { createBrowserPassStore } from '../storage/browser-pass-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractScanFn, createContractStore } from '../storage/contract-store.js';

afterEach(() => { vi.useRealTimers(); });

const MINUTE = 60_000;
const BANK = { page: '7:BANK', url: 'https://online.bank.example/pay', title: 'Confirm it is you' };
const ORIGIN = 'https://online.bank.example';
const SENDER = 'no-reply@mail.bank.example';
const PASSCODE = 'Your security code is 482 915.\n\nIt confirms this payment: £1,940.00 to Larch & Sons Timber. Never share it.';
const SAYS = 'Your security code is •••. It confirms this payment: £1,940.00 to Larch & Sons Timber. Never share it.';
const mail = (record_id = 'm1', over: { text?: string; subject?: string; from?: string; check?: string; ago?: number; direction?: string } = {}): CollectionRecord => {
  const at = Date.now() - (over.ago ?? MINUTE);
  return { record_id, source_id: record_id, received_at: at, modified_at: at, size_bytes: 1, body_inline: over.text ?? PASSCODE,
    hot_fields: { subject: over.subject ?? 'Your security code', from: over.from ?? SENDER, direction: over.direction ?? 'inbound', sender_check: over.check ?? 'v1:pass' } };
};
const REF = { slug: 'main', record_id: 'm1' };
/** One mailbox, read at each look: `mails` may grow while a question waits. */
const mailbox = (mails: CollectionRecord[], lookNow = vi.fn()) => ({
  lookNow, slug: 'main', list: () => [...mails], get: (id: string) => mails.find((one) => one.record_id === id) ?? null,
}) as unknown as Pick<Collection, 'slug' | 'list' | 'get' | 'lookNow'> & { lookNow: ReturnType<typeof vi.fn> };
const codes = (mails: CollectionRecord[], more: Partial<EmailedCodesDeps> = {}) => createEmailedCodes({ mailboxes: () => [mailbox(mails)], timeZone: () => 'UTC', ...more });

describe('D-423 — the code for a page, from an email that has just come', () => {
  it('on its sender’s own page: the code as the field takes it, its email, and what the email says around it', async () => {
    const { offer, named } = await codes([mail()]).find(ORIGIN);
    expect(offer).toEqual({ code: '482915', email: REF, code_from: SENDER, says: SAYS,
      came: expect.stringMatching(/^came by email (at|on .* at) \d\d:\d\d: “Your security code”, from no-reply@mail\.bank\.example\.$/) });
    expect(named).toBeUndefined();
  });

  it('the newest one of the last fifteen minutes, never from what the owner sent or Recued’s own question by email', async () => {
    const older = mail('m0', { text: 'Your security code is 111222.', ago: 5 * MINUTE });
    expect((await codes([older, mail()]).find(ORIGIN)).offer?.code).toBe('482915');
    expect(await codes([mail('m1', { ago: 16 * MINUTE })]).find(ORIGIN)).toEqual({});
    expect(await codes([mail('m1', { direction: 'outbound' })]).find(ORIGIN)).toEqual({});
    const own = mail('m2', { subject: 'Approve: type 482915 [#ask-0f8fad5b-d9cb-469f-a165-70867728950e]', ago: 0 });
    const isOwnAsk = vi.fn(async () => true);
    expect((await codes([own, older], { isOwnAsk }).find(ORIGIN)).offer?.email.record_id).toBe('m0');
  });

  it('⛔ never on a page that is not its sender’s, nor from a forged address: named, and no digits', async () => {
    const elsewhere = await codes([mail()]).find('https://bank-example.test');
    expect(elsewhere).toEqual({ named: { email: REF, words: expect.stringMatching(
      /^The newest sign-in code came by email .*: “Your security code”, from no-reply@mail\.bank\.example\. Recued does not offer it here, because this page is not that sender’s\.$/) } });
    const forged = await codes([mail('m1', { check: 'v1:fail' })]).find(ORIGIN);
    expect(forged.named?.words).toMatch(/The sender’s address may be forged\. Recued does not offer it here\.$/);
    expect(JSON.stringify([elsewhere, forged])).not.toMatch(/482\s?915/);
    // An older one that is this page's sender's own is offered all the same.
    expect((await codes([mail('m2', { from: 'code@shop.example', ago: 0 }), mail()]).find(ORIGIN)).offer?.email).toEqual(REF);
  });

  it('a sender nobody confirmed: offered, said, and no standing yes to go by', async () => {
    const { offer } = await codes([mail('m1', { check: 'v1:unknown' })]).find(ORIGIN);
    expect(offer).toMatchObject({ code: '482915', came: expect.stringContaining('Recued could not confirm the sender.') });
    expect(offer).not.toHaveProperty('code_from');
  });

  it('waits for one on its way, and has the mailboxes look now; with no mailbox it does not wait', async () => {
    vi.useFakeTimers();
    const mails: CollectionRecord[] = [], box = mailbox(mails);
    const found = createEmailedCodes({ mailboxes: () => [box], timeZone: () => 'UTC' }).find(ORIGIN, { ms: 8_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(box.lookNow.mock.calls.length).toBe(2);
    mails.push(mail());
    await vi.advanceTimersByTimeAsync(500);
    expect((await found).offer?.code).toBe('482915');
    let done = false;
    void createEmailedCodes({ mailboxes: () => [] }).find(ORIGIN, { ms: 8_000 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('⛔ one that was typed, by whoever and however it was written, is only named: a second payment asks before its own code is there', async () => {
    vi.useFakeTimers();
    const older = mail('m0', { text: 'Your security code is 111222.', ago: 5 * MINUTE });
    const mails = [older, mail()], emailed = codes(mails);
    emailed.typed('Larch & Sons Timber'); emailed.typed('1,940.00');
    expect((await emailed.find(ORIGIN)).offer?.code).toBe('482915');
    emailed.typed('482-915');
    const same = emailed.find(ORIGIN, { ms: 2_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    // Nor is the one before it, which the newest one has replaced.
    expect(await same).toEqual({ newest: expect.any(String), named: { email: REF, words: expect.stringMatching(
      /^The newest sign-in code came by email .*: “Your security code”, from no-reply@mail\.bank\.example\. It has been typed already, so Recued does not offer it again\.$/) } });
    const newer = emailed.find(ORIGIN, { ms: 8_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    mails.push(mail('m2', { text: 'Your security code is 777111.', ago: 0 }));
    await vi.advanceTimersByTimeAsync(500);
    expect((await newer).offer).toMatchObject({ code: '777111', email: { record_id: 'm2' } });
    // Typed by the owner's hand before its email is here: used all the same.
    emailed.typed('640118');
    mails.push(mail('m3', { text: 'Your security code is 640 118.', ago: 0 }));
    expect(await emailed.find(ORIGIN)).not.toHaveProperty('offer');
  });

  it('one the owner stopped at is offered again, after the wait for a newer one', async () => {
    vi.useFakeTimers();
    const emailed = codes([mail()]);
    emailed.stopped(REF);
    const same = emailed.find(ORIGIN, { ms: 2_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await same).offer).toMatchObject({ code: '482915', stopped: true });
  });

  it('for the owner’s card, the code read from its email; a yes covers it once', async () => {
    const mails = [mail(), mail('m2', { text: 'Lunch on Friday?', subject: 'Lunch' })], emailed = codes(mails);
    expect([await emailed.codeIn(REF), await emailed.codeIn({ slug: 'main', record_id: 'm2' }), await emailed.codeIn({ slug: 'other', record_id: 'm1' }), await emailed.codeIn({ slug: 'main', record_id: 'gone' })])
      .toEqual(['482915', undefined, undefined, undefined]);
    const { offer } = await emailed.find(ORIGIN);
    emailed.cover('run-1', ORIGIN, offer);
    const covered = (run_id = 'run-1', origin = ORIGIN) => emailed.covered(run_id, origin);
    expect([await covered('run-2'), await covered('run-1', 'https://shop.example'), await covered(), await covered()]).toEqual([undefined, undefined, offer, undefined]);
    // A later question of the run that showed none takes the earlier yes back.
    emailed.cover('run-1', ORIGIN, offer);
    emailed.cover('run-1', ORIGIN, undefined);
    expect(await covered()).toBeUndefined();
    // Nor does one stand once another run has typed the code, or a newer one has come, itself typed by now.
    emailed.cover('run-1', ORIGIN, offer);
    mails.push(mail('m3', { text: 'Your security code is 777111.', ago: 0 }));
    emailed.typed('777111');
    expect(await covered()).toBeUndefined();
    mails.pop();
    emailed.cover('run-1', ORIGIN, offer);
    emailed.typed('482915');
    expect(await covered()).toBeUndefined();
  });

  it('what the email says around the code: enough to see what it is for, no links, and the code covered everywhere', () => {
    expect(saysAroundCode(PASSCODE, '482915')).toBe(SAYS);
    expect(saysAroundCode('482915 is your code. Again: 482-915. https://bank.example/verify?code=482915 Bye.', '482915')).toBe('••• is your code. Again: •••. Bye.');
    const long = saysAroundCode(`${'Hello there, dear customer. '.repeat(20)}Your code is 482915. ${'Some more words follow. '.repeat(20)}`, '482915');
    expect(long).toMatch(/^… .*Your code is •••\. Some more .* …$/);
    expect(long.length).toBeLessThan(320);
    expect(saysAroundCode('It confirms your payment.', '482915')).toBe('It confirms your payment.');
  });

  const CODE = { do: 'type', ref: 'e5', secret: 'sign-in code' };
  it.each<[string, unknown[], number | undefined]>([
    ['its one step', [CODE, { do: 'click', ref: 'e6' }], 1],
    ['a step that only reads or types before it', [{ do: 'type', ref: 'e1', value: 'Dana' }, { do: 'read' }, { ...CODE, submit: true }], 3],
    ['⛔ a click before it, which may have the site send a new code', [{ do: 'click', ref: 'e2' }, CODE], undefined],
    ['⛔ a form sent before it', [{ do: 'type', ref: 'e1', value: 'Dana', submit: true }, CODE], undefined],
    ['two of them', [CODE, { ...CODE, ref: 'e8' }], undefined],
    ['none', [{ do: 'type', ref: 'e1', secret: 'password' }], undefined],
  ])('the step a held sequence’s question shows it for: %s', (_name, steps, step) => {
    expect(codeStepOf('dom-act', { page: BANK.page, steps })).toBe(step);
  });
  it('and none for another action', () => { expect([codeStepOf('dom-write', { steps: [CODE] }), codeStepOf(undefined, {}), codeStepOf('dom-act', null)]).toEqual([undefined, undefined, undefined]); });
});

describe('D-423 — the question at the step, with the code from its email', () => {
  const request = (over: Partial<BrowserSecretRequest> = {}): BrowserSecretRequest =>
    ({ run_id: 'run-1', kind: 'sign-in code', origin: ORIGIN, field: 'name:otp', label: 'Code', browser: 'inst-work', browser_name: 'Work', ...over });
  const setup = async (mails: CollectionRecord[] = [mail()], more: { waitMs?: number } = {}) => {
    const asks: Array<{ message: { title: string; text: string; chat?: { text: string } }; options: Array<{ id: string; label: string }>; payload: Record<string, unknown> }> = [];
    const closed: Array<[string, string | undefined]> = [];
    let handler: (payload: Record<string, unknown>, answer: { option: string }) => void | Promise<void> = () => undefined;
    const notifier = {
      ask: vi.fn(async (message, options, { payload }) => { asks.push({ message, options: [...options], payload }); return { ask_id: `ask-${String(asks.length)}` }; }),
      cancelAsk: vi.fn(async (id: string, options?: { note?: string }) => { closed.push([id, options?.note]); return 'cancelled' as const; }),
      listOpenAsks: async () => [], registerAskHandler: (kind: string, one: typeof handler) => { if (kind === BROWSER_SECRET_ASK_KIND) handler = one; },
    } as unknown as BrowserSecretNotifier;
    const activity = createInMemoryCollection<ActivityEntry>();
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), activity);
    const emailed = codes(mails), secrets = createBrowserSecrets();
    await secrets.install({ notifier, auditLog, emailed, ...more });
    const until = async (count: number): Promise<void> => { for (let i = 0; i < 100 && asks.length < count; i += 1) await vi.advanceTimersByTimeAsync(10); };
    return { asks, closed, secrets, emailed, auditLog, until, answer: (n: number, option: string) => handler(asks[n - 1]!.payload, { option }) };
  };
  const rows = async (auditLog: Awaited<ReturnType<typeof setup>>['auditLog']): Promise<Array<Record<string, unknown>>> =>
    (await auditLog.listActivities()).map(({ action, detail }) => ({ action, ...JSON.parse(detail ?? '{}') as Record<string, unknown> })).reverse();

  it('shows its email and what it says, never the digits; one tap types it', async () => {
    vi.useFakeTimers();
    const t = await setup();
    const answer = t.secrets.resolve(request());
    await t.until(1);
    const [ask] = t.asks;
    expect(ask!.message.title).toBe('The sign-in code for online.bank.example');
    expect(ask!.message.text.split('\n')).toEqual([
      'A step in “Work” needs the sign-in code online.bank.example sent you, to type into the field “Code”.',
      expect.stringMatching(/^It came by email .*: “Your security code”, from no-reply@mail\.bank\.example\.$/),
      `The email says: “${SAYS}”`,
      '“Type it in” enters it, for this one step. The task waits 5 minutes for your answer.', BROWSER_SECRET_OTHER_CODE_LINE,
    ]);
    expect(ask!.message.chat!.text).toContain('To use another code, send it here, as a message on its own.');
    expect(ask!.options).toEqual([{ id: BROWSER_SECRET_OFFER_OPTION, label: 'Type it in' }, { id: BROWSER_SECRET_STOP_OPTION, label: 'Stop the task' }]);
    expect(ask!.payload.typed_from).toEqual({ sources: [{ words: expect.stringMatching(/^It came by email /), email: REF, says: SAYS }], code_in: REF });
    await t.answer(1, BROWSER_SECRET_OFFER_OPTION);
    expect(await answer).toEqual({ value: '482915', from: 'email' });
    expect(await rows(t.auditLog)).toMatchObject([{ action: 'browser_secret_asked', email: REF }, { action: 'browser_secret_given', email: REF, by: 'tap', remembered: false }]);
    expect(JSON.stringify([t.asks, await t.auditLog.listActivities()])).not.toMatch(/482\s?915/);
    // The same code asked for again, the page having refused it, say: it is used, so nothing is offered, and the owner sees why.
    t.secrets.typed!('482915'); // as the browser step does once the text is in the page
    const again = t.secrets.resolve(request());
    await vi.advanceTimersByTimeAsync(8_500);
    expect(t.asks[1]!.message.text).toContain('from no-reply@mail.bank.example. It has been typed already, so Recued does not offer it again.');
    expect(t.asks[1]!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_STOP_OPTION]);
    await t.answer(2, BROWSER_SECRET_STOP_OPTION);
    expect(await again).toEqual({ refused: 'you stopped the task here, at the step that needed the sign-in code online.bank.example sent you' });
  });

  it.each([['990011', '990011'], ['990 011', '990011'], [' 990-011', '990011'], ['QX7-RT2', 'QX7-RT2']])('another code by hand still goes, as before: %j as %s', async (written, value) => {
    vi.useFakeTimers();
    const t = await setup();
    const answer = t.secrets.resolve(request());
    await t.until(1);
    expect(await t.secrets.give('ask-1', written, false)).toBe(true);
    expect(await answer).toEqual({ value, from: 'owner' });
  });

  it('asked before the email came: asked again with the code, the first question closed with why', async () => {
    vi.useFakeTimers();
    const mails: CollectionRecord[] = [], t = await setup(mails);
    const extendBudget = vi.fn(), answer = t.secrets.resolve(request({ extendBudget }));
    await vi.advanceTimersByTimeAsync(8_500);
    expect(t.asks).toHaveLength(1);
    expect(t.asks[0]!.message.text).toBe('A step in “Work” needs the sign-in code online.bank.example sent you, to type into the field “Code”. Give it in the Recued app, on this '
      + 'ask: it goes to your browser for that one step and is kept nowhere else. Do not send it in a chat. The task waits 5 minutes for it.');
    expect(t.asks[0]!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_STOP_OPTION]);
    // Three minutes into the five.
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    mails.push(mail('m1', { ago: 0 }));
    await vi.advanceTimersByTimeAsync(2_100);
    expect(t.asks).toHaveLength(2);
    expect(t.closed).toEqual([['ask-1', 'The code came by email: the next question shows it.']]);
    expect(t.asks[1]!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_STOP_OPTION]);
    // It leaves the owner three minutes, which are not the run's.
    expect(t.asks[1]!.message.text).toContain('The task waits 3 minutes for your answer.');
    expect(extendBudget.mock.calls.map(([ms]) => Math.round(ms as number / MINUTE * 10) / 10)).toEqual([0.1, 5, expect.closeTo(1.2, 0)]);
    // A chat app's code goes to the question that is open.
    expect([...t.secrets.typedSecretAsks()]).toEqual([['ask-1', 'ended'], ['ask-2', 'waiting']]);
    await vi.advanceTimersByTimeAsync(2.5 * MINUTE);
    await t.answer(2, BROWSER_SECRET_OFFER_OPTION);
    expect(await answer).toEqual({ value: '482915', from: 'email' });
  });

  it('nobody answers: the step stops after the time the last question gave', async () => {
    vi.useFakeTimers();
    const t = await setup([mail()], { waitMs: MINUTE });
    const answer = t.secrets.resolve(request());
    await vi.advanceTimersByTimeAsync(MINUTE + 100);
    expect(await answer).toEqual({ refused: 'nobody gave the sign-in code online.bank.example sent you within a minute, so the task stopped at this step' });
    expect(t.closed).toEqual([['ask-1', undefined]]);
  });

  it('⛔ a code from another sender is named and not offered', async () => {
    vi.useFakeTimers();
    const t = await setup([mail('m1', { from: 'codes@shop.example' })]);
    const answer = t.secrets.resolve(request());
    await vi.advanceTimersByTimeAsync(8_500);
    expect(t.asks[0]!.message.text).toContain('from codes@shop.example. Recued does not offer it here, because this page is not that sender’s.\nGive it in the Recued app');
    expect(t.asks[0]!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_STOP_OPTION]);
    expect(t.asks[0]!.payload.typed_from).toEqual({ sources: [{ words: expect.any(String), email: REF }] });
    await t.answer(1, BROWSER_SECRET_OFFER_OPTION);
    await t.answer(1, BROWSER_SECRET_STOP_OPTION);
    expect(await answer).toHaveProperty('refused');
  });

  it('“Always allow codes from …” keeps the yes; with it standing nothing is asked, but for a code typed before', async () => {
    vi.useFakeTimers();
    const mails = [mail()], t = await setup(mails), standing = new Set<string>();
    const allow = vi.fn((sender: string) => { standing.add(sender); }), use = vi.fn((sender: string) => standing.has(sender));
    const first = t.secrets.resolve(request({ codes: { allow, use } }));
    await t.until(1);
    expect(t.asks[0]!.options).toEqual([{ id: BROWSER_SECRET_OFFER_OPTION, label: 'Type it in' },
      { id: BROWSER_SECRET_ALWAYS_OPTION, label: 'Always allow codes from no-reply@mail.bank.example here' }, { id: BROWSER_SECRET_STOP_OPTION, label: 'Stop the task' }]);
    await t.answer(1, BROWSER_SECRET_ALWAYS_OPTION);
    expect(await first).toEqual({ value: '482915', from: 'email' });
    expect(allow).toHaveBeenCalledWith(SENDER, expect.any(String));
    mails.push(mail('m2', { text: 'Your security code is 777111.', ago: 0 }));
    expect(await t.secrets.resolve(request({ codes: { allow, use } }))).toEqual({ value: '777111', from: 'email' });
    expect(t.asks).toHaveLength(1);
    expect((await rows(t.auditLog)).map(({ action, by }) => [action, by])).toContainEqual(['browser_secret_given', 'standing']);
    t.secrets.typed!('777111'); // as the browser step does once the text is in the page
    void t.secrets.resolve(request({ codes: { allow, use } }));
    await vi.advanceTimersByTimeAsync(8_500);
    expect(t.asks).toHaveLength(2);
    // Offered for an app or a chat a pass can name, and for a sender Recued could confirm.
    const unknown = await setup([mail('m1', { check: 'v1:unknown' })]);
    void unknown.secrets.resolve(request({ codes: { allow, use } }));
    await unknown.until(1);
    expect(unknown.asks[0]!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_STOP_OPTION]);
  });

  it('the yes to the held step covers the code its question showed, late too; a newer one is asked about', async () => {
    vi.useFakeTimers();
    const mails = [mail()], t = await setup(mails);
    const shown = async () => { t.emailed.cover('run-1', ORIGIN, (await t.emailed.find(ORIGIN)).offer); };
    await shown();
    // An hour later, when the email is no longer a new one.
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    expect(await t.secrets.resolve(request({ approved: true }))).toEqual({ value: '482915', from: 'email' });
    expect((await rows(t.auditLog)).map(({ action, by }) => [action, by])).toEqual([['browser_secret_given', 'question']]);
    mails.push(mail('m2', { text: 'Your security code is 777111.', ago: MINUTE }));
    await shown();
    // Not without the owner's yes to this step…
    void t.secrets.resolve(request());
    await t.until(1);
    // …nor for a code that came after it.
    mails.push(mail('m3', { text: 'Your security code is 555000.', ago: 0 }));
    void t.secrets.resolve(request({ approved: true }));
    await t.until(2);
    expect(t.asks.map(({ payload }) => (payload.typed_from as { code_in: { record_id: string } }).code_in.record_id)).toEqual(['m2', 'm3']);
  });
});

const APP: ExecutionSource & { contract_id: string } = { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent-1', tool_call_id: 'tc-1', mcp_token_id: 'tok-1', contract_id: 'k-app' };
const CONTRACT = { contract_id: 'k-app', contract_version: 'v1', allowed_tools: ['dom-act'], approval_required: ['write', 'admin'], scope_restrictions: [], resolved_at: 1 } as unknown as ContractSnapshot;
const SITE = { principal: { kind: 'ai_app' as const, contract_id: 'k-app' }, recipe: 'browser-step', site: ORIGIN };

describe('D-423 — one question for a held step and its code, over a real run', () => {
  const ok = (outputs: Record<string, unknown>): DispatchOutcome => ({ kind: 'completed', bridge_client_token_id: 'bridge-1', attempts: 1,
    result: { command_id: 'c', duration_ms: 3, bridge_version: '9.9.9', idempotency_key_seen: false, status: 'ok', outputs } as BridgeResult });
  const world = async (mails: CollectionRecord[], steps: readonly unknown[], others: readonly unknown[] = steps) => {
    const recipe = (recipe_id: string, its: readonly unknown[]) => ({ recipe_id, version: 1, ttl: 60, metadata: { name: 'Browser step', description: 'Steps on a page.', author: 'test', supported_platforms: ['test'] },
      variables: {}, prefetch_steps: [], steps: [{ id: 'act', op: 'core.dom.act', args: { target: '*://*/*', page: BANK.page, steps: its } }], output: { sidebar: [] } }) as unknown as RecipeDefinition;
    const recipeStore = createRecipeStore('/nonexistent');
    recipeStore.register(recipe('browser-step', steps));
    recipeStore.register(recipe('other-step', others));
    const manifests = createManifestRegistry('/nonexistent');
    for (const manifest of KERNEL_MANIFESTS) manifests.register(manifest);
    const contracts = createContractStore(new Database(':memory:'));
    const definitionStore = createContractDefinitionStore(contracts), grantEntryStore = createContractGrantEntryStore(contracts);
    const browserPasses = createBrowserPassStore(new Database(':memory:'));
    const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
    const askStore = createAskStore(createInMemoryCollection<PendingAsk>()), sent: unknown[] = [];
    const block = createNotificationBlock({ askStore, channels: [createUiChannel({ busSink: (event) => { sent.push(event); } })],
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()) });
    const held = new Map<string, Checkpoint>();
    const checkpointStore = { write: async (c: Checkpoint) => { held.set(c.checkpoint_id, c); }, get: async (id: string) => held.get(id) ?? null, delete: async (id: string) => { held.delete(id); },
      listByRun: async (id: string) => [...held.values()].filter((c) => c.run_id === id), list: async () => [...held.values()], size: async () => held.size } as unknown as CheckpointStore;
    const dispatch = vi.fn(async (request: DispatchRequest): Promise<DispatchOutcome> => request.action === 'describe'
      ? ok({ ...BANK, role: request.args.ref === 'e5' ? 'text box' : 'button', label: request.args.ref === 'e5' ? 'Code' : 'Confirm', protected: request.args.ref === 'e5' })
      : request.action === 'inspect' || request.action === 'reread' ? ok({ ...BANK, truncated: false, html: '<input ref="e5"><button ref="e6">Confirm</button>' })
        : ok({ ...BANK, written: 1, clicked: 1 }));
    const emailDeps: EmailedCodesDeps = { mailboxes: () => [mailbox(mails)], timeZone: () => 'UTC' };
    const deps = { recipeStore, baseVault: {}, instanceId: 'one-tap', browserPasses, auditLog, checkpointStore, preflightNotifier: block,
      opAdmissionGate: createOpAdmissionGate({ grantEntryStore, definitionStore }), contractOverlay: createContractOverlayResolver({ definitionStore, grantEntryStore }),
      contractScan: createContractScanFn(contracts), commitStore: createCommitStore(createInMemoryCollection<Commit>()),
      executorConfig: { manifests, bridgeDispatcherRef: () => ({ dispatch, cancel: vi.fn(), canResolve: () => false }) },
      approvalResumeAuthority: { resolve: () => ({ admitted: true, execution_source: APP, contract_snapshot: CONTRACT }) },
      typedOrigin: createTypedOrigin(emailDeps), emailedCodes: createEmailedCodes(emailDeps) } as unknown as ExecuteHandlerDeps;
    const resumer = createPreflightResumer({ getExecuteDeps: () => deps, auditLog });
    registerPreflightHandler(block, { checkpointStore, resumer });
    await browserSecrets.install({ notifier: block, auditLog, emailed: deps.emailedCodes! });
    const start = (recipe_id = 'browser-step') => handleExecute(deps, { recipe_id, trigger_source: 'mcp', execution_source: APP, contract_snapshot: CONTRACT } as Parameters<typeof handleExecute>[1]);
    /** The same with no email of it there yet: the eight seconds it waits pass at once. */
    const startWaiting = async (): Promise<void> => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      let held = false;
      void start().then(() => { held = true; });
      for (let i = 0; i < 2_000 && !held; i += 1) { await vi.advanceTimersByTimeAsync(100); await new Promise((resolve) => { setImmediate(resolve); }); }
      vi.useRealTimers();
      expect(held).toBe(true);
    };
    /** The open questions as the owner's app gets them. */
    const open = async () => (await handlePendingAsks({ listOpenAsks: () => block.listOpenAsks(), emailedCodeIn: deps.emailedCodes!.codeIn } as never)).asks;
    const until = async (done: () => boolean | Promise<boolean>): Promise<void> => { for (let i = 0; i < 200 && !(await done()); i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); };
    return { start, startWaiting, open, until, browserPasses, auditLog, held, sent, answer: (ask_id: string, option: string) => block.submitAnswer({ ask_id, option, via: 'ui' }),
      did: () => dispatch.mock.calls.map(([{ action, args }]) => [action, args.value ?? args.ref]).filter(([action]) => !['describe', 'inspect', 'reread', 'list_tabs'].includes(action as string)) };
  };
  const STEPS = [{ do: 'type', ref: 'e5', secret: 'sign-in code' }, { do: 'click', ref: 'e6' }];

  it('names the email and shows its code to the owner; the yes types it and goes on, and nothing keeps the digits', async () => {
    const w = await world([mail()], STEPS);
    const response = await w.start();
    expect(response.awaiting_approval, JSON.stringify(response.errors)).toBe(true);
    const [ask, ...none] = await w.open();
    expect(none).toEqual([]);
    expect(ask!.email_code).toBe('482915');
    expect(ask!.typed_from).toEqual({ step: 1, code_in: REF, sources: [{ words: expect.stringMatching(/^The sign-in code for step 1 came by email .*: “Your security code”, from no-reply@mail\.bank\.example\.$/), email: REF, says: SAYS }] });
    expect(ask!.text).toContain('1. Types your sign-in code into the text box “Code”. It is the one that came by email.\n2. Clicks the button “Confirm”.');
    expect(ask!.text).toContain(`\nThe email says: “${SAYS}”`);
    expect(w.did()).toEqual([]);
    // What the app got, what the run goes on from, what every channel was sent, and the audit: while it waits, and after.
    const kept = async () => JSON.stringify([response, w.sent, [...w.held.values()], await w.auditLog.listByRecipe('browser-step', 10), await w.auditLog.listActivities()]);
    expect([w.held.size, w.sent.length > 0]).toEqual([1, true]);
    expect(await kept()).not.toMatch(/482\s?915/);
    await w.answer(ask!.ask_id, 'approve');
    expect(w.did()).toEqual([['fill', '482915'], ['click', 'e6']]);
    expect(await w.open()).toEqual([]);
    expect(await kept()).not.toMatch(/482\s?915/);
  });

  it('no email yet: the held step asks as before, and its code when the step runs', async () => {
    const mails: CollectionRecord[] = [], w = await world(mails, STEPS);
    await w.startWaiting();
    const [ask] = await w.open();
    expect(ask).not.toHaveProperty('email_code');
    expect(ask!.text).toContain('Recued asks you for it when the step runs.');
    mails.push(mail('m1', { ago: 0 }));
    // The run goes on under that answer, and waits in it for the code.
    const goesOn = w.answer(ask!.ask_id, 'approve');
    await w.until(async () => (await w.open()).some(({ title }) => title?.startsWith('The sign-in code')));
    const [code] = await w.open();
    expect(code).toMatchObject({ title: 'The sign-in code for online.bank.example', email_code: '482915', secret_prompt: { kind: 'sign-in code' } });
    await w.answer(code!.ask_id, BROWSER_SECRET_OFFER_OPTION);
    await goesOn;
    expect(w.did()).toEqual([['fill', '482915'], ['click', 'e6']]);
  });

  it.each([
    ['Recued', STEPS], ['the app itself, as text', [{ do: 'type', ref: 'e5', value: '482 915' }]],
  ])('⛔ a second payment, its email not there yet: the code %s has typed is not offered again', async (_who, first) => {
    const w = await world([mail()], STEPS, first);
    await w.start('other-step');
    const [ask] = await w.open();
    expect(ask!.typed_from?.sources[0]!.email).toEqual(REF);
    await w.answer(ask!.ask_id, 'approve');
    expect(w.did()).toHaveLength(first.length);
    await w.startWaiting();
    const [next] = await w.open();
    expect(next).not.toHaveProperty('email_code');
    expect(next!.text).toContain('Recued asks you for it when the step runs.');
  });

  it('where the site is always allowed, only the code asks; after its “Always” neither does', async () => {
    const mails = [mail()], w = await world(mails, STEPS);
    w.browserPasses.mint({ key: SITE, host: 'online.bank.example', kind: 'always', now: Date.now() });
    const first = w.start();
    await w.until(async () => (await w.open()).length === 1);
    const [code] = await w.open();
    expect(code!.options.map(({ id }) => id)).toEqual([BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_ALWAYS_OPTION, BROWSER_SECRET_STOP_OPTION]);
    await w.answer(code!.ask_id, BROWSER_SECRET_ALWAYS_OPTION);
    expect((await first).success).toBe(true);
    expect(w.browserPasses.listPasses(Date.now()).map(({ key, kind }) => [key, kind])).toContainEqual([browserCodePassKey(SITE, SENDER), 'always']);
    mails.push(mail('m2', { text: 'Your security code is 777111.', ago: 0 }));
    expect((await w.start()).success).toBe(true);
    expect(await w.open()).toEqual([]);
    expect(w.did().filter(([action]) => action === 'fill')).toEqual([['fill', '482915'], ['fill', '777111']]);
  });
});
