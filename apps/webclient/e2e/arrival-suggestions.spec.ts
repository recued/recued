/** D-348 §8.8 slices 4c, 4d — path 2's suggestion in the app: its card on the email it was made for, with A5's answers
 *  (Do it, Edit as Do it with the owner's words, Not this one, Never for this kind) and Make it an automation (A4), and
 *  its held change named in Approvals, with a link to that email.
 *
 *  The suggestions service is a fixture (the server's is `backend/server/src/__tests__/d-348-arrival-suggestions*.test.ts`);
 *  the methods' handler with its owner check, and the mail collection with its handlers, are the real ones. What only a
 *  browser shows: the card placed in the reader, the owner's words and caret kept through a repaint of the reader, a
 *  narrow page that does not scroll sideways, and the link from Approvals opening the email with its card. */
import Database from 'better-sqlite3';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  RpcError, type ArrivalSuggestion, type CollectionListQuery, type CollectionRecord, type MailConversationRequest,
  type MailMessageRef,
} from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { ArrivalSuggestions } from '../../../backend/server/src/arrival-suggestions.js';
import { makeArrivalSuggestionsHandlers } from '../../../backend/server/src/arrival-suggestions-handler.js';
import { makeCollectionHandlers } from '../../../backend/server/src/collections/collection-handler.js';
import { createInstanceStore } from '../../../backend/server/src/collections/instance-store.js';
import { createGmailProvider, GMAIL_MODIFY_SCOPE } from '../../../backend/server/src/collections/mail/gmail-provider.js';
import { createMailCollection, mailRecordIdForSource } from '../../../backend/server/src/collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import type { ClientTokenStore } from '../../../backend/server/src/pairing/client-tokens.js';
import { createBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const SLUG = 'work';
const ACCOUNT = 'owner@example.test';
const NAME = 'Forward an email, as you did for bills from Acme Power';
const TEXT = 'Prepared as you handled the last three bills from Acme Power.';

/** The mailbox: Acme Power's bills, one each month, and a gas bill the owner never handled the same way. */
const EMAILS = new Map([
  ['acme-jan', { subject: 'Your Acme Power bill for January', from: 'billing@acme-power.example', at: 1_795_000_000_000 }],
  ['acme-feb', { subject: 'Your Acme Power bill for February', from: 'billing@acme-power.example', at: 1_795_100_000_000 }],
  ['acme-mar', { subject: 'Your Acme Power bill for March', from: 'billing@acme-power.example', at: 1_795_200_000_000 }],
  ['gas-jan', { subject: 'Beta Gas statement', from: 'statements@beta-gas.example', at: 1_795_050_000_000 }],
]);

const suggestionOf = (source: string, note: string, extra: Partial<ArrivalSuggestion> = {}): ArrivalSuggestion => ({
  suggestion_id: `suggestion-${source}`, type: 'bill', key_value: 'Acme Power', recipe_name: NAME, text: TEXT,
  email: { slug: SLUG, record_id: mailRecordIdForSource(source) }, email_at: EMAILS.get(source)!.at,
  settings: [{ key: 'to', label: 'Forward to', value: 'books@accountant.example' }],
  written: [{ key: 'note', label: 'Note', text: note, editable: true }],
  run_id: `run-${source}`, ask_id: `ask-${source}`, status: 'waiting', accepted_in_a_row: 0, at: EMAILS.get(source)!.at,
  ...extra,
});

/** What Make it an automation makes, in this fixture. */
const AUTOMATION = { recipe_id: 'from-your-handling-1', trigger_id: 'trigger-1', dish_id: 'dish-1' };
const REHEARSAL_HREF = '#automation/triggers/trigger-1/rehearsal';

interface Fixture {
  suggestions: ArrivalSuggestion[];
  /** Answered with the approvals before the card's answer arrives. */
  answeredElsewhere: Set<string>;
  calls: Array<{ method: string; args: unknown }>;
  /** An email whose list read waits until `release`. */
  hold?: { readonly record_id: string; readonly until: Promise<void>; readonly release: () => void };
  /** Make it an automation: how the next presses fail, in order; with none left, it is made. */
  automateFails?: Array<'not_configured' | 'conflict'>;
  /** A press whose reply waits until `release`. */
  automateHold?: { readonly until: Promise<void>; readonly release: () => void };
}

/** Every suggestion of `key_value` changed, as the server keeps a never and an automation for the key. */
const forKey = (fx: Fixture, key_value: string, change: Partial<ArrivalSuggestion>): void => {
  fx.suggestions = fx.suggestions.map((suggestion) => (suggestion.key_value === key_value ? { ...suggestion, ...change } : suggestion));
};

/** The fixture service, as the server's keeps it: Not this one and Never are both a no; an answered suggestion shows
 *  no ask, and what was sent only when the owner changed it. */
const serviceOf = (fx: Fixture): ArrivalSuggestions => ({
  consider: async () => {},
  list: async (filter) => fx.suggestions.filter((suggestion) => (filter?.email !== undefined
    ? suggestion.email.slug === filter.email.slug && suggestion.email.record_id === filter.email.record_id
    : suggestion.status === 'waiting')),
  answer: async (suggestion_id, answer, written) => {
    const index = fx.suggestions.findIndex((suggestion) => suggestion.suggestion_id === suggestion_id);
    if (index < 0) throw new RpcError('not_found', 'There is no such suggestion.', 404);
    const { ask_id: _ask, ...suggestion } = fx.suggestions[index]!;
    if (fx.answeredElsewhere.has(suggestion_id)) {
      fx.suggestions[index] = { ...suggestion, status: 'accepted', written: [] };
      throw new RpcError('conflict', 'This suggestion was answered already.', 409);
    }
    if (suggestion.status !== 'waiting') throw new RpcError('conflict', 'This suggestion was answered already.', 409);
    const status = answer !== 'do_it' ? 'declined' as const : written !== undefined ? 'edited' as const : 'accepted' as const;
    fx.suggestions[index] = { ...suggestion, status, written: written === undefined ? [] : suggestion.written.map((setting) =>
      ({ key: setting.key, label: setting.label, text: written[setting.key] ?? setting.text })) };
    if (answer === 'never') forKey(fx, suggestion.key_value, { never: true });
    return { suggestion_id, status };
  },
  automate: async (suggestion_id) => {
    const suggestion = fx.suggestions.find((entry) => entry.suggestion_id === suggestion_id);
    if (suggestion === undefined) throw new RpcError('not_found', 'There is no such suggestion.', 404);
    await fx.automateHold?.until;
    const fails = fx.automateFails?.shift();
    if (fails === 'not_configured') throw new RpcError('not_configured', 'Making an automation is unavailable on this server.', 503);
    if (fails === 'conflict') {
      // Said never to on another device first.
      forKey(fx, suggestion.key_value, { never: true });
      throw new RpcError('conflict', 'You said never for this kind of email.', 409);
    }
    forKey(fx, suggestion.key_value, { automation: AUTOMATION });
    return { suggestion_id, ...AUTOMATION, rehearsal: { saved: true, cases: 7 } };
  },
});

/** The held send's ask, as the approvals list it, and an ask of something else. */
const asksOf = (fx: Fixture) => [
  ...fx.suggestions.filter((suggestion) => suggestion.status === 'waiting' && suggestion.ask_id !== undefined)
    .map((suggestion) => ({
      ask_id: suggestion.ask_id, title: `Approve: ${NAME}`, created_at: suggestion.at,
      text: `${NAME} wants to send an email.\nWrite actions change data outside Recued, so Recued held it for you.\n\nApprove?`,
      options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
    })),
  {
    ask_id: 'ask-other', title: 'Approve: Add a task', created_at: 1_795_000_500_000,
    text: 'A recipe wants to add a task.\nWrite actions change your data in Recued, so Recued held it for you.\n\nApprove?',
    options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
  },
];

const setup = async (page: Page, testInfo: TestInfo, suggestions: ArrivalSuggestion[]) => {
  const fx: Fixture = { suggestions, answeredElsewhere: new Set(), calls: [] };
  const db = new Database(':memory:');
  const credentials = new Map([
    ['gmail.work.access_token', 'fixture-token'], ['gmail.work.expires_at', String(Date.now() + 3_600_000)],
  ]);
  const accountStore = {
    get: async (key: string) => credentials.get(key) ?? null,
    set: async (key: string, value: string) => { credentials.set(key, value); },
    delete: async (key: string) => { credentials.delete(key); },
  };
  const provider = createGmailProvider({
    slug: SLUG, accountStore,
    providerConfig: { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'fixture', clientSecret: 'fixture' },
    config: () => ({ account_slug: SLUG, account_email: ACCOUNT, backfill_days: 30, poll_seconds: 30, granted_scopes: [GMAIL_MODIFY_SCOPE] }),
    fetcher: async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/labels')) return Response.json({ labels: [{ id: 'INBOX', name: 'Inbox', type: 'system' }] });
      const sourceId = /\/messages\/([^/]+)$/u.exec(path)?.[1] ?? '';
      const email = EMAILS.get(sourceId);
      if (!email) throw new Error(`Unexpected Gmail fixture request ${path}`);
      const raw = Buffer.from([
        `From: ${email.from}`, `To: ${ACCOUNT}`, `Subject: ${email.subject}`, `Message-ID: <${sourceId}@example.test>`,
        'Content-Type: text/plain', '', `${email.subject}. The amount is due on the 20th.`,
      ].join('\r\n')).toString('base64url');
      return Response.json({ id: sourceId, threadId: `thread-${sourceId}`, internalDate: String(email.at), labelIds: ['INBOX'], raw });
    },
  });
  const collection = createMailCollection({
    db, slug: SLUG, provider, bus: createWarehouseEventBus(), blobs: createBlobStore(testInfo.outputPath('cas')),
    gate: createStorageGate({ quota: 1_000_000, reservePct: 0, surface: 'arrival-suggestions-test' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1_000_000 }),
  });
  const registry = createCollectionRegistry(); registry.register(collection);
  const instances = { ...createInstanceStore({ db }), getIncarnation: () => 'work-v1' };
  const collections = makeCollectionHandlers({ registry, mailEnroll: { instances, accountStore } })!.handlers;
  const mailClient: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'Owner', connected_at: 0 };
  for (const [source_id, email] of EMAILS) {
    const record: CollectionRecord = {
      record_id: mailRecordIdForSource(source_id), source_id, received_at: email.at, modified_at: email.at,
      body_inline: email.subject, size_bytes: email.subject.length,
      hot_fields: { thread_id: `thread-${source_id}`, subject: email.subject, from: email.from, to: [ACCOUNT],
        direction: 'inbound', folder: 'INBOX', is_read: true, is_flagged: false,
        rfc_message_id: `<${source_id}@example.test>`, labels: ['INBOX'], has_attachments: false },
    };
    collection.upsert(record);
  }
  const tokens: Pick<ClientTokenStore, 'get'> = {
    get: (token_id) => (token_id === 'paired-browser'
      ? { token_id, client_kind: 'webclient', revoked_at: null, metadata: { instance_id: 'browser' } }
      : null) as ReturnType<ClientTokenStore['get']>,
  };
  const suggestionHandlers = makeArrivalSuggestionsHandlers({ suggestions: serviceOf(fx), clientTokens: tokens }).handlers;
  const owner = webclientCaller('browser', { client_token_id: 'paired-browser' });
  await page.exposeFunction('__arrivalSuggestionsRpc', async (method: string, args: Record<string, unknown>) => {
    try {
      if (method.startsWith('automation.arrival_suggestions.')) {
        fx.calls.push({ method, args });
        if ((args.email as { record_id?: string } | undefined)?.record_id === fx.hold?.record_id) await fx.hold?.until;
        return { result: await suggestionHandlers[method as keyof typeof suggestionHandlers](args as never, owner) };
      }
      if (method === 'notification.pending_asks') return { result: { asks: asksOf(fx) } };
      if (method === 'collection.listInstances') return { result: { instances: [
        { platform: 'mail', slug: SLUG, adapter_type: 'gmail', account_email: ACCOUNT, auth_state: 'healthy', caps: {} },
      ] } };
      if (method === 'collection.list' && args.platform === 'mail')
        return { result: await collections[method](args as unknown as CollectionListQuery, mailClient) };
      if (method === 'collection.get' && args.platform === 'mail')
        return { result: await collections[method]({ platform: 'mail', slug: SLUG, record_id: String(args.record_id) }, mailClient) };
      if (method === 'collection.mail.message.get') return { result: await collections[method](args as unknown as MailMessageRef, mailClient) };
      if (method === 'collection.mail.conversation.get')
        return { result: await collections[method](args as unknown as MailConversationRequest, mailClient) };
      return undefined;
    } catch (error) {
      if (error instanceof RpcError) return { error: { code: error.code, message: error.message } };
      throw error;
    }
  });
  await page.addInitScript(() => {
    const host = window as unknown as { __arrivalSuggestionsRpc: (method: string, args: unknown) => Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => host.__arrivalSuggestionsRpc(method, args) });
  });
  return { fx, close: async () => { await collection.close(); db.close(); } };
};

/** A query, so the page loads again with the fixture in place (a new hash alone loads nothing), and for the mail the
 *  Inbox view, which reads the mailbox's records. */
const open = async (page: Page, hash: 'data/mail' | 'approvals') => {
  await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#${hash}`);
  if (hash === 'data/mail') await page.getByRole('combobox', { name: 'Mailbox view', exact: true }).selectOption('INBOX');
};
const emailRow = (page: Page, source: string) => page.locator(`[data-collection-record="${mailRecordIdForSource(source)}"]`);
const reader = (page: Page) => page.getByRole('article', { name: 'Email message', exact: true });
const cardOf = (page: Page, source: string) => page.locator(`[data-arrival-suggestion="suggestion-${source}"]`);
const answers = (fx: Fixture) => fx.calls.filter((call) => call.method === 'automation.arrival_suggestions.answer')
  .map((call) => call.args);
const noSidewaysScroll = (page: Page) => page.evaluate(() =>
  document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('the card on the email: what it would do, the owner\'s words and caret through a repaint, and Do it with them',
  async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { fx, close } = await setup(page, testInfo, [suggestionOf('acme-jan', 'For January.')]);
    try {
      await open(page, 'data/mail');
      await emailRow(page, 'acme-jan').click();
      const card = cardOf(page, 'acme-jan');
      await expect(card).toBeVisible();
      // In the reader, before the email's words.
      expect(await card.evaluate((node) => node.closest('article')?.getAttribute('aria-label'))).toBe('Email message');
      await expect(card.getByText(TEXT, { exact: true })).toBeVisible();
      await expect(card.getByText(NAME, { exact: true })).toBeVisible();
      await expect(card.getByText('Forward to: books@accountant.example', { exact: true })).toBeVisible();
      await expect(card.getByText('Nothing is done until you choose. You can change the note first.', { exact: true }))
        .toBeVisible();
      const note = card.getByRole('textbox', { name: 'Note', exact: true });
      await expect(note).toHaveValue('For January.');
      expect(fx.calls[0]).toEqual({ method: 'automation.arrival_suggestions.list',
        args: { email: { slug: SLUG, record_id: mailRecordIdForSource('acme-jan') } } });

      const doIt = card.getByRole('button', { name: 'Do it', exact: true });
      await expect(doIt).toBeVisible();
      await note.click();
      await note.press('End');
      await note.pressSequentially(' Paid on the 3rd.');
      await expect(card.getByRole('button', { name: 'Do it with your change', exact: true })).toBeVisible();
      await note.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(4, 4));

      // A repaint of the reader (facts changed: the open email's are read again) puts the card back with the owner's
      // words, focus and caret where they were.
      await reader(page).evaluate((node) => { (window as unknown as { __oldReader: Element }).__oldReader = node; });
      await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
        kind: 'mail_fact', subkind: 'facts', cursor: Date.now() + 10_000 } }));
      await expect.poll(() => page.evaluate(() =>
        (window as unknown as { __oldReader: Element }).__oldReader.isConnected)).toBe(false);
      await expect(note).toHaveValue('For January. Paid on the 3rd.');
      expect(await note.evaluate((field: HTMLTextAreaElement) =>
        [document.activeElement === field, field.selectionStart, field.selectionEnd])).toEqual([true, 4, 4]);

      await card.getByRole('button', { name: 'Do it with your change', exact: true }).click();
      await expect(card.getByRole('status')).toHaveText('You approved it with your change.');
      await expect(card.getByText('For January. Paid on the 3rd.', { exact: true })).toBeVisible();
      await expect(card.getByRole('button')).toHaveText(['Make it an automation']);
      expect(answers(fx)).toEqual([{ suggestion_id: 'suggestion-acme-jan', answer: 'do_it',
        written: { note: 'For January. Paid on the 3rd.' } }]);

      // Another issuer's email has no card; back on the bill, the server's word stands.
      await emailRow(page, 'gas-jan').click();
      await expect(page.getByRole('heading', { name: 'Beta Gas statement', exact: true })).toBeVisible();
      await expect.poll(() => fx.calls.filter((call) =>
        JSON.stringify(call.args).includes(mailRecordIdForSource('gas-jan'))).length).toBe(1);
      await expect(page.locator('[data-arrival-suggestion]')).toHaveCount(0);
      await emailRow(page, 'acme-jan').click();
      await expect(cardOf(page, 'acme-jan').getByRole('status')).toHaveText('You approved it with your change.');
      await expect(cardOf(page, 'acme-jan').getByText('For January. Paid on the 3rd.', { exact: true })).toBeVisible();
    } finally {
      await close();
    }
  });

test('on a phone: a blank note is never sent, Not this one, Never for this kind, and an answer given elsewhere',
  async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const { fx, close } = await setup(page, testInfo, [
      suggestionOf('acme-jan', 'For January.'), suggestionOf('acme-feb', 'For February.'), suggestionOf('acme-mar', 'For March.'),
    ]);
    fx.answeredElsewhere.add('suggestion-acme-mar');
    const back = page.getByRole('button', { name: '← Back', exact: true });
    try {
      await open(page, 'data/mail');
      await emailRow(page, 'acme-jan').click();
      const jan = cardOf(page, 'acme-jan');
      await expect(jan).toBeVisible();
      expect(await noSidewaysScroll(page)).toBe(true);
      await jan.getByRole('textbox', { name: 'Note', exact: true }).fill('   ');
      await jan.getByRole('button', { name: 'Do it', exact: true }).click();
      await expect(jan.getByRole('alert')).toHaveText('Write the note, or choose Not this one.');
      expect(answers(fx)).toEqual([]);
      await jan.getByRole('button', { name: 'Not this one', exact: true }).click();
      await expect(jan.getByRole('status')).toHaveText('You said no, so nothing was done.');
      await expect(jan.getByText('For January.', { exact: true })).toBeVisible();
      await back.click();

      await emailRow(page, 'acme-feb').click();
      const feb = cardOf(page, 'acme-feb');
      await feb.getByRole('button', { name: 'Never for this kind', exact: true }).click();
      await expect(feb.getByRole('status'))
        .toHaveText('Nothing was done, and Recued won’t suggest this again for these emails.');
      // Nothing to make an automation of either.
      await expect(feb.getByRole('button')).toHaveCount(0);
      await back.click();

      // Approved with the approvals before this answer: the card reads what became of it.
      await emailRow(page, 'acme-mar').click();
      const mar = cardOf(page, 'acme-mar');
      await mar.getByRole('button', { name: 'Do it', exact: true }).click();
      await expect(mar.getByRole('status')).toHaveText('You approved it as prepared.');
      await expect(mar.getByRole('button')).toHaveCount(0);
      expect(answers(fx)).toEqual([
        { suggestion_id: 'suggestion-acme-jan', answer: 'not_this_one' },
        { suggestion_id: 'suggestion-acme-feb', answer: 'never' },
        { suggestion_id: 'suggestion-acme-mar', answer: 'do_it' },
      ]);
      expect(await noSidewaysScroll(page)).toBe(true);
    } finally {
      await close();
    }
  });

test('Approvals names a suggestion\'s held change and opens its email, where the card takes every answer',
  async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { fx, close } = await setup(page, testInfo, [suggestionOf('acme-jan', 'For January.')]);
    try {
      await open(page, 'approvals');
      const held = page.locator('[data-recued-approvals-focus]').filter({ hasText: `Approve: ${NAME}` });
      const line = held.locator('[data-arrival-suggestion-ask="suggestion-acme-jan"]');
      await expect(line).toHaveText(`${TEXT} Open the email to change what it wrote, or to stop suggestions like it.`);
      await expect(page.locator('[data-recued-approvals-focus]').filter({ hasText: 'Approve: Add a task' })
        .locator('[data-arrival-suggestion-ask]')).toHaveCount(0);
      expect(fx.calls.some((call) => call.method === 'automation.arrival_suggestions.list'
        && JSON.stringify(call.args) === '{}')).toBe(true);
      await line.getByRole('link', { name: 'Open the email', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Your Acme Power bill for January', exact: true })).toBeVisible();
      await expect(cardOf(page, 'acme-jan').getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('For January.');
    } finally {
      await close();
    }
  });

test('a read of one email still going does not stand for the next email\'s', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { fx, close } = await setup(page, testInfo, [suggestionOf('acme-jan', 'For January.'), suggestionOf('acme-feb', 'For February.')]);
  let release = (): void => {};
  const until = new Promise<void>((resolve) => { release = resolve; });
  fx.hold = { record_id: mailRecordIdForSource('acme-jan'), until, release };
  try {
    await open(page, 'data/mail');
    await emailRow(page, 'acme-jan').click();
    await expect.poll(() => fx.calls.length).toBe(1);
    await emailRow(page, 'acme-feb').click();
    await expect(cardOf(page, 'acme-feb').getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('For February.');
    fx.hold.release();
    await expect(cardOf(page, 'acme-feb')).toBeVisible();
    await expect(cardOf(page, 'acme-jan')).toHaveCount(0);
    await emailRow(page, 'acme-jan').click();
    await expect(cardOf(page, 'acme-jan').getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('For January.');
  } finally {
    fx.hold?.release();
    await close();
  }
});

test('Make it an automation: there from the first card, offered after three approved as prepared, and made, linked from every card',
  async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { fx, close } = await setup(page, testInfo, [
      suggestionOf('acme-jan', 'For January.'), suggestionOf('acme-mar', 'For March.', { accepted_in_a_row: 2 }),
    ]);
    let release = (): void => {};
    fx.automateHold = { until: new Promise<void>((resolve) => { release = resolve; }), release: () => release() };
    try {
      await open(page, 'data/mail');
      // The first card: there, below the answers, which lead while it waits.
      await emailRow(page, 'acme-jan').click();
      const jan = cardOf(page, 'acme-jan');
      const janMake = jan.getByRole('button', { name: 'Make it an automation', exact: true });
      await expect(janMake).toBeVisible();
      await expect(janMake).not.toHaveClass(/primary/u);
      await expect(jan.getByRole('button', { name: 'Do it', exact: true })).toHaveClass(/primary/u);
      await expect(jan.getByText(/^You approved the last 3/u)).toHaveCount(0);

      // Two approved as prepared before this one: approved too, the offer comes, and it leads.
      await emailRow(page, 'acme-mar').click();
      const mar = cardOf(page, 'acme-mar');
      await expect(mar.getByText(/^You approved the last 3/u)).toHaveCount(0);
      await mar.getByRole('button', { name: 'Do it', exact: true }).click();
      await expect(mar.getByRole('status')).toHaveText('You approved it as prepared.');
      await expect(mar.getByText('You approved the last 3 as prepared. Make it an automation: it starts switched off, and you '
        + 'see what it would have done with your past emails before you switch it on.', { exact: true })).toBeVisible();
      const make = mar.getByRole('button', { name: 'Make it an automation', exact: true });
      await expect(make).toHaveClass(/primary/u);

      // Pressed: it says so while the server makes it, then what was made, with its rehearsal, where focus lands.
      await make.click();
      await expect(mar.getByRole('button', { name: 'Making it…', exact: true })).toBeDisabled();
      fx.automateHold.release();
      const made = mar.locator('[data-arrival-suggestion-automation]');
      await expect(made.getByRole('status')).toHaveText('Made an automation, switched off: no more are suggested for these '
        + 'emails. Its rehearsal holds 7 of your past emails: see what it would have done with each, then switch it on there.');
      const rehearse = made.getByRole('link', { name: 'Rehearse it', exact: true });
      await expect(rehearse).toHaveAttribute('href', REHEARSAL_HREF);
      await expect(rehearse).toBeFocused();
      const presses = fx.calls.filter((call) => call.method === 'automation.arrival_suggestions.automate');
      expect(presses).toEqual([{ method: 'automation.arrival_suggestions.automate',
        args: { suggestion_id: 'suggestion-acme-mar', request_id: expect.stringMatching(/^[a-zA-Z0-9_-]+$/u) } }]);

      // Every card of these emails says so, from the server; the one still waiting can still be answered.
      await emailRow(page, 'acme-jan').click();
      await expect(jan.locator('[data-arrival-suggestion-automation]').getByRole('status'))
        .toHaveText('These emails have an automation now: rehearse it and switch it on from its page.');
      await expect(jan.getByRole('link', { name: 'Open it', exact: true })).toHaveAttribute('href', REHEARSAL_HREF);
      await expect(jan.getByRole('button', { name: 'Make it an automation', exact: true })).toHaveCount(0);
      await expect(jan.getByRole('button', { name: 'Do it', exact: true })).toBeEnabled();
    } finally {
      fx.automateHold?.release();
      await close();
    }
  });

test('on a phone: a press that fails says so and can be pressed again; one refused for a never reads what became of it',
  async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const { fx, close } = await setup(page, testInfo, [
      suggestionOf('acme-jan', 'For January.'),
      suggestionOf('gas-jan', 'For the January statement.', { key_value: 'Beta Gas',
        text: 'Prepared as you handled the last three bills from Beta Gas.' }),
    ]);
    fx.automateFails = ['not_configured'];
    const back = page.getByRole('button', { name: '← Back', exact: true });
    try {
      await open(page, 'data/mail');
      await emailRow(page, 'acme-jan').click();
      const jan = cardOf(page, 'acme-jan');
      await jan.getByRole('button', { name: 'Make it an automation', exact: true }).click();
      await expect(jan.getByRole('alert')).toHaveText('Making an automation is unavailable on this server.');
      await jan.getByRole('button', { name: 'Make it an automation', exact: true }).click();
      await expect(jan.getByRole('link', { name: 'Rehearse it', exact: true })).toHaveAttribute('href', REHEARSAL_HREF);
      await expect(jan.getByRole('alert')).toHaveCount(0);
      // One press, pressed again: the same request, so the server makes it once.
      const presses = fx.calls.filter((call) => call.method === 'automation.arrival_suggestions.automate')
        .map((call) => (call.args as { request_id: string }).request_id);
      expect(presses).toHaveLength(2);
      expect(presses[1]).toBe(presses[0]);
      expect(await noSidewaysScroll(page)).toBe(true);
      await back.click();

      // Said never to on another device: the card reads it, and there is nothing to make.
      fx.automateFails = ['conflict'];
      await emailRow(page, 'gas-jan').click();
      const gas = cardOf(page, 'gas-jan');
      await gas.getByRole('button', { name: 'Make it an automation', exact: true }).click();
      await expect(gas.locator('[data-arrival-suggestion-automation]')).toHaveCount(0);
      await expect(gas.getByRole('button', { name: 'Not this one', exact: true })).toBeEnabled();
      expect(await noSidewaysScroll(page)).toBe(true);
    } finally {
      await close();
    }
  });
