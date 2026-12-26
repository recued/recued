/** D-348 §8 slice 2 (2d) — path 1's offer in the app: under the answer of the third run in Chat, on Automation, and
 *  the trigger's rehearsal that "Yes, set it up" leads to (`#automation/triggers/<id>/rehearsal`). D-417 slice 3 — and
 *  the same for files.
 *
 *  The offers service is a fixture (the server's is `backend/server/src/__tests__/d-348-arrival-offers*.test.ts` and
 *  `d-417-arrival-file-offers*.test.ts`); the methods' handler with its owner check, and the chat store and handlers,
 *  are the real ones. */
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import { RpcError, type ArrivalOffer, type EventTrigger, type RehearsalView } from '@recued/contracts';
import type { ArrivalOffers } from '../../../backend/server/src/arrival-offers.js';
import { createExpectedFiles } from '../../../backend/server/src/expected-files.js';
import { createPreapprovalCodec } from '../../../backend/server/src/storage/preapproval-codec.js';
import { makeArrivalOffersHandlers } from '../../../backend/server/src/arrival-offers-handler.js';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import type { ClientTokenStore } from '../../../backend/server/src/pairing/client-tokens.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import { chatHandlerOrchestrator, webclientCaller } from './helpers/handler-fixtures.js';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const SESSION = 'owner-chat';
const DAY = 86_400_000;
const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'arrival-offers' };

const bills: ArrivalOffer = {
  offer_id: 'offer-bills', type: 'bill', key_field: 'issuer', key_value: 'Acme Power',
  recipe_id: 'forward-mail', recipe_name: 'Forward an email',
  text: 'You ran “Forward an email” on the last three bills from Acme Power, with the same settings each time.',
  question: 'Do it automatically from now on?',
  settings: [
    { key: 'to', label: 'Forward to', value: 'books@accountant.example' },
    { key: 'note', label: 'Note', value: 'For the books' },
  ],
  asks: [{ op: 'mail-send', label: 'Send an email', why: 'It changes data outside Recued.' }],
  turn: { session_id: SESSION, turn_id: 't-3' },
  emails: [1, 2, 3].map((n) => ({ email: { slug: 'main', record_id: `acme-${n}` }, email_at: FIXED_NOW - (4 - n) * 30 * DAY })),
};
const streamly: ArrivalOffer = {
  ...bills, offer_id: 'offer-streamly', type: 'subscription', key_field: 'service', key_value: 'Streamly',
  recipe_id: 'save-mail-attachments', recipe_name: 'Save an email’s attachments',
  text: 'You ran “Save an email’s attachments” on the last three emails about your Streamly subscription, with the same settings each time.',
  settings: [{ key: 'folder', label: 'Folder', value: 'Subscriptions' }],
  asks: [],
  turn: { session_id: 'other-chat', turn_id: 't-9' },
};

/** Its newest file's name, as long as an offer says one (80), with nothing a line could break at. */
const LONG_NAME = `Statement_${'0123456789'.repeat(7)}`.slice(0, 79) + '…';
const statements: ArrivalOffer = {
  offer_id: 'offer-statements', type: 'file', name_shape: 'statement #-#.pdf',
  recipe_id: 'save-file-to-folder', recipe_name: 'Save a file to a folder',
  text: `You ran “Save a file to a folder” on the last three files named like “${LONG_NAME}” that came by email, with the same settings each time.`,
  question: bills.question,
  settings: [{ key: 'folder', label: 'Folder', value: 'Statements' }],
  asks: [{ op: 'file-save-to-folder', label: 'Save a file into a folder', why: 'It changes data outside Recued.' }],
  turn: { session_id: SESSION, turn_id: 't-3' },
  files: [1, 2, 3].map((n) => ({ file_ref: `file:${n}`, filename: `Statement 2026-0${n}.pdf`, received_at: FIXED_NOW - (4 - n) * 30 * DAY })),
};
const statementsTrigger: EventTrigger = {
  trigger_id: 'trigger-statements', recipe_id: 'save-file-to-folder', publisher_id: 'recued-core', dish_id: 'dish-files',
  pattern: 'data.file.received.file.created', enabled: false, created_at: FIXED_NOW, last_fired_at: null, last_error: null, origin: 'user',
  filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'statement #-#.pdf' },
};

const billsTrigger: EventTrigger = {
  trigger_id: 'trigger-bills', recipe_id: 'forward-mail', publisher_id: 'recued-core', dish_id: 'dish-main',
  pattern: 'mail_fact.bill', enabled: false, created_at: FIXED_NOW, last_fired_at: null, last_error: null, origin: 'user',
  filter: { 'record.issuer': 'Acme Power' },
};

const configuration = (enabled: boolean) => ({
  kind: 'trigger' as const, enabled, pattern: 'mail_fact.bill', filter: { 'record.issuer': 'Acme Power' }, fields: null,
  watch_interval_ms: null,
});
const rehearsalView = (): RehearsalView => ({
  target: { kind: 'trigger', id: 'trigger-bills' }, label: 'Forward an email', supported: true,
  recipe_id: 'forward-mail', dish_id: 'dish-main', time_zone: 'UTC', interval_ms: null, current: configuration(false),
  revision: 1, live_digest: 'basis-1',
  draft: { revision: 1, digest: 'draft-1', base_digest: 'basis-1', created_at: FIXED_NOW, document: {
    title: 'Bills from Acme Power: past emails', candidate: configuration(true),
    cases: [{ id: 'acme-3', name: '2026-12-01 · Acme Power · one of the three you ran it on', expected: 'start', input: {
      kind: 'event', source_ready: true, chat_mail: false,
      event: { platform: 'mail_fact', slug: 'bill', entity_type: 'bill', event_kind: 'created', record_id: 'acme-3',
        at: FIXED_NOW, record: { issuer: 'Acme Power' } },
    } }],
  } },
  drafts: [{ revision: 1, title: 'Bills from Acme Power: past emails', created_at: FIXED_NOW }],
  qualification: null, history: [],
});

interface Fixture {
  offers: ArrivalOffer[];
  readonly calls: Array<{ readonly method: string; readonly args: Record<string, unknown> }>;
  trigger?: EventTrigger;
  armFailure?: RpcError;
  /** The list's answer in place of the handler's: a server from before offers, or one that could not be reached. */
  listFailure?: { code: string; message: string };
  /** Holds the list's answer until it settles: the cards then arrive after Chat's paint. */
  listGate?: Promise<void>;
}

const setup = async (page: Page, options: {
  readonly turnsAfter?: number;
  readonly expected?: { now: number; csv?: boolean; tick?: () => Promise<void> };
  /** The third run was held for approval: it reports in a turn of its own after the turn that asked (D-337). */
  readonly heldResult?: boolean;
} = {}): Promise<Fixture> => {
  const fx: Fixture = { offers: [bills, streamly], calls: [] };
  const key = randomBytes(32);
  const db = new Database(':memory:');
  ensureChatSchema(db);
  const store = createChatStore(db, () => key);
  store.createSession({ id: SESSION, title: 'Bills' });
  let ts = 0;
  const append = (id: string, role: 'user' | 'assistant' | 'system', content: string, turn_id: string) => store.appendMessage({
    id, session_id: SESSION, role, content, ts: FIXED_NOW - 10_000 + ++ts, turn_id, target_server: 'self',
    picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'fixture', model_id: 'fixture' },
  });
  for (const n of [1, 2, 3]) {
    await append(`ask-${n}`, 'user', `Forward the Acme Power bill to my accountant (${n})`, `t-${n}`);
    if (n === 3) await append('answer-3a', 'assistant', 'Forwarding it now.', 't-3');
    await append(n === 3 ? 'answer-3b' : `answer-${n}`, 'assistant', `Forwarded the Acme Power bill (${n}).`, `t-${n}`);
  }
  if (options.heldResult) {
    await append('approved-3', 'system', 'Approved: Forward an email.', 't-3-result');
    await append('result-3', 'assistant', 'The Acme Power bill has been forwarded to your accountant.', 't-3-result');
  }
  for (let n = 4; n < 4 + (options.turnsAfter ?? 0); n++) {
    await append(`ask-${n}`, 'user', `What is due this week? (${n})`, `t-${n}`);
    await append(`answer-${n}`, 'assistant', `Nothing else is due this week (${n}). ${'Your calendar is clear. '.repeat(6)}`, `t-${n}`);
  }
  const service: ArrivalOffers = {
    list: async () => fx.offers,
    never: (offer_id) => {
      fx.offers = fx.offers.filter((offer) => offer.offer_id !== offer_id);
      return { offer_id };
    },
    arm: async (offer_id) => {
      if (fx.armFailure) throw fx.armFailure;
      fx.offers = fx.offers.filter((offer) => offer.offer_id !== offer_id);
      fx.trigger = offer_id === statements.offer_id ? statementsTrigger : billsTrigger;
      return { offer_id, trigger_id: fx.trigger.trigger_id, dish_id: fx.trigger.dish_id!, rehearsal: { saved: true, cases: 5 } };
    },
  };
  const tokens: Pick<ClientTokenStore, 'get'> = {
    get: (token_id) => (token_id === 'paired-phone'
      ? { token_id, client_kind: 'webclient', revoked_at: null, metadata: { instance_id: 'browser' } }
      : null) as ReturnType<ClientTokenStore['get']>,
  };
  const expected = options.expected;
  const example = { record_id: 'file:sample', filename: 'Sales 2026-03.pdf', source: 'reports',
    pattern: 'sales #-#.pdf', version: 'one' };
  if (expected?.csv) {
    example.filename = 'Sales 2026-03.csv';
    example.pattern = 'sales #-#.csv';
  }
  const source = { slug: 'reports', key: 'sales', location: 'folder' };
  const expectedFiles = expected && createExpectedFiles({
    db, codec: createPreapprovalCodec(() => key), timeZone: () => 'UTC', now: () => expected.now, canRun: () => true,
    files: {
      sources: () => [{ slug: 'reports', label: 'Reports' }], examples: () => ({ examples: [example] }),
      example: () => ({ source, example, at: FIXED_NOW - DAY }),
      check: () => expected.csv ? { source, example: { ...example, record_id: 'file:later', version: 'two',
        filename: 'Sales 2026-04.csv' }, at: Date.parse('2026-04-03T16:00Z') } : 'missing',
    },
    readCsv: async id => Buffer.from('SKU,Stock,Date\nA,' + (id === 'file:sample' ? '8,2026-03-27' : '0,2026-04-03')),
    auditLog: { logActivity: async () => {} }, notifier: { notify: async () => {} },
  });
  if (expectedFiles && expected) expected.tick = expectedFiles.tick;
  const offers = makeArrivalOffersHandlers({ offers: service, clientTokens: tokens, ...(expectedFiles && { expectedFiles }) }).handlers;
  const chat = makeChatHandlers({ store, selfSignature: signature, orchestrator: chatHandlerOrchestrator() })!.handlers;
  const client = webclientCaller('browser', { client_token_id: 'paired-phone' });
  await page.exposeFunction('__arrivalOffersRpc', async (method: string, args: Record<string, unknown>) => {
    try {
      if (method.startsWith('automation.arrival_offers.')) {
        fx.calls.push({ method, args });
        if (method === 'automation.arrival_offers.list' && fx.listGate) await fx.listGate;
        if (method === 'automation.arrival_offers.list' && fx.listFailure) return { error: fx.listFailure };
        return { result: await offers[method as keyof typeof offers](args as never, client) };
      }
      if (method === 'chat.session.get' || method === 'chat.sessions.list') {
        return { result: await chat[method](args as never, client) };
      }
      if (method === 'triggers.list') return { result: { triggers: fx.trigger ? [fx.trigger] : [] } };
      if (method === 'automation.rehearsal.get') return { result: rehearsalView() };
    } catch (error) {
      return { error: { code: error instanceof RpcError ? error.code : 'internal', message: error instanceof Error ? error.message : String(error) } };
    }
    return undefined;
  });
  await page.addInitScript(() => Object.assign(window, {
    __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __arrivalOffersRpc(method: string, args: unknown): Promise<unknown> }).__arrivalOffersRpc(method, args),
  }));
  return fx;
};

const callsOf = (fx: Fixture, method: string) => fx.calls.filter((entry) => entry.method === `automation.arrival_offers.${method}`);

test('the offer sits under the answer of the third run, and Yes leads to the rehearsal of what it set up', async ({ page }) => {
  const fx = await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
  const card = page.locator('[data-arrival-offer="offer-bills"]');
  await expect(card).toBeVisible();
  // Under the turn's last answer only; the other conversation's offer is not in this one.
  await expect(page.locator('[data-recued-chat-route-message="answer-3b"] [data-arrival-offer]')).toHaveCount(1);
  await expect(page.locator('[data-arrival-offer]')).toHaveCount(1);
  await expect(card.locator('.arrival-offer-text')).toHaveText(bills.text);
  await expect(card.locator('.arrival-offer-question')).toHaveText('Do it automatically from now on?');
  await expect(card.locator('.arrival-offer-settings li')).toHaveText(['Forward to: books@accountant.example', 'Note: For the books']);
  await expect(card.locator('.arrival-offer-asks li')).toHaveText(['Send an email. It changes data outside Recued.']);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // By keyboard: the press keeps focus in the card while it is set up, then lands on the rehearsal's link.
  await card.getByRole('button', { name: 'Yes, set it up', exact: true }).focus();
  await page.keyboard.press('Enter');
  const rehearse = card.getByRole('link', { name: 'Rehearse it', exact: true });
  await expect(rehearse).toBeFocused();
  await expect(rehearse).toHaveAttribute('href', '#automation/triggers/trigger-bills/rehearsal');
  await expect(card.getByRole('status')).toHaveText('Set up and switched off. Its rehearsal holds 5 of your past emails: '
    + 'see what it would have done with each, then switch it on there.');
  expect(callsOf(fx, 'arm')).toHaveLength(1);
  expect(callsOf(fx, 'arm')[0]!.args.offer_id).toBe('offer-bills');
  expect(String(callsOf(fx, 'arm')[0]!.args.request_id)).toMatch(/^[a-zA-Z0-9_-]{1,100}$/u);

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#automation\/triggers\/trigger-bills\/rehearsal$/u);
  const rehearsal = page.locator('details').filter({ has: page.locator('summary', { hasText: /^Rehearsal and reviewed activation$/u }) });
  await expect(rehearsal).toHaveJSProperty('open', true);
  await expect(page.getByRole('button', { name: 'Test saved configuration', exact: true })).toBeVisible();
});

test('a run held for approval reports in a turn of its own: the offer sits under that result, before the owner\'s next message', async ({ page }) => {
  // Found live (D-348 slice 3): under the third turn's own answer, the card sat above "Approved: …" and the result.
  await setup(page, { heldResult: true, turnsAfter: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
  await expect(page.locator('[data-arrival-offer="offer-bills"]')).toBeVisible();
  await expect(page.locator('[data-recued-chat-route-message="result-3"] [data-arrival-offer]')).toHaveCount(1);
  await expect(page.locator('[data-arrival-offer]')).toHaveCount(1);
  const below = async (upper: string, lower: string) => page.evaluate(([a, b]) => {
    const first = document.querySelector(a!)!; const second = document.querySelector(b!)!;
    return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }, [upper, lower]);
  expect(await below('[data-recued-chat-route-message="approved-3"]', '[data-arrival-offer="offer-bills"]')).toBe(true);
  expect(await below('[data-arrival-offer="offer-bills"]', '[data-recued-chat-route-message="ask-4"]')).toBe(true);
});

/** The transcript's distance from its end, and where a message sits in the view. */
const gapBelow = (page: Page) => page.locator('[data-recued-chat-route-messages]')
  .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
const topOf = (page: Page, message_id: string) => page.locator(`[data-recued-chat-route-message="${message_id}"]`)
  .evaluate((el) => el.getBoundingClientRect().top);

test('a card that arrives after the paint, under the last answer, is followed by a reader at the bottom', async ({ page }) => {
  const fx = await setup(page);
  let release!: () => void;
  fx.listGate = new Promise((resolve) => { release = resolve; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
  await expect(page.locator('[data-recued-chat-route-message="answer-3b"]')).toBeVisible();
  await expect.poll(() => callsOf(fx, 'list').length).toBe(1);
  await expect.poll(() => gapBelow(page)).toBeLessThanOrEqual(1);
  release();
  await expect(page.locator('[data-arrival-offer="offer-bills"]')).toBeAttached();
  await expect.poll(() => gapBelow(page)).toBeLessThanOrEqual(1);
  await expect(page.locator('[data-arrival-offer="offer-bills"]').getByRole('button', { name: 'Yes, set it up', exact: true }))
    .toBeInViewport();
});

for (const anchoring of ['browser', 'none'] as const) {
  test(`a card that lands above the view keeps the message being read where it was (${anchoring === 'none'
    ? 'with the engine’s scroll anchoring turned off' : 'with the engine’s scroll anchoring'})`, async ({ page }) => {
    const fx = await setup(page, { turnsAfter: 10 });
    let release!: () => void;
    fx.listGate = new Promise((resolve) => { release = resolve; });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
    if (anchoring === 'none') await page.addStyleTag({ content: '[data-recued-chat-route-messages] { overflow-anchor: none !important; }' });
    const reading = page.locator('[data-recued-chat-route-message="answer-8"]');
    await expect(reading).toBeAttached();
    await expect.poll(() => callsOf(fx, 'list').length).toBe(1);
    // Scrolled up: answer-8 at the top of the view, the third run's answer above it, the end below. Chat's own paints
    // while the conversation opens take the view to its end, so the scroll is repeated until it holds.
    await expect(async () => {
      await reading.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(300);
      expect(await gapBelow(page)).toBeGreaterThan(24);
    }).toPass();
    const before = await topOf(page, 'answer-8');
    release();
    await expect(page.locator('[data-arrival-offer="offer-bills"]')).toBeAttached();
    expect(await page.locator('[data-arrival-offer="offer-bills"]').evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(100);
    // A card can add half a pixel. The engines round scrollTop in opposite directions at that midpoint.
    await expect.poll(async () => Math.abs(await topOf(page, 'answer-8') - before)).toBeLessThanOrEqual(0.5);
  });
}

test('Automation lists every offer: Never ends one, and a Yes the server refuses says why', async ({ page }) => {
  const fx = await setup(page);
  fx.armFailure = new RpcError('conflict', 'This offer is gone: the emails it counted have changed.', 409);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  const slot = page.locator('[data-arrival-offers]');
  await expect(slot.locator('[data-arrival-offer]')).toHaveCount(2);
  await expect(slot.getByRole('heading', { name: 'You do these the same way each time', exact: true })).toBeVisible();
  const streamlyCard = slot.locator('[data-arrival-offer="offer-streamly"]');
  await expect(streamlyCard.locator('.arrival-offer-asks')).toHaveCount(0);
  await expect(streamlyCard.getByRole('link', { name: 'Open the chat where you last ran it', exact: true }))
    .toHaveAttribute('href', '#chat/session/other-chat');

  await streamlyCard.getByRole('button', { name: 'Never for this kind', exact: true }).click();
  await expect(streamlyCard.getByRole('status')).toHaveText('Recued won’t offer this again for these emails.');
  expect(callsOf(fx, 'never').map((entry) => entry.args)).toEqual([{ offer_id: 'offer-streamly' }]);

  const billsCard = slot.locator('[data-arrival-offer="offer-bills"]');
  const yes = billsCard.getByRole('button', { name: 'Yes, set it up', exact: true });
  await yes.click();
  await expect(billsCard.getByRole('alert')).toHaveText('This offer is gone: the emails it counted have changed.');
  await expect(yes).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  // Pressed again, it sends the same request id: a reply lost on the way gets what the first press made.
  fx.armFailure = undefined;
  await yes.click();
  await expect(billsCard.getByRole('link', { name: 'Rehearse it', exact: true })).toBeVisible();
  const ids = callsOf(fx, 'arm').map((entry) => entry.args.request_id);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);

  // Read again: the server lists neither, the one ended and the one set up.
  await page.reload();
  await expect.poll(() => callsOf(fx, 'list').length).toBe(2);
  await expect(page.locator('[data-arrival-offers]')).toHaveAttribute('hidden', '');
  await expect(page.locator('[data-arrival-offer]')).toHaveCount(0);
});

test('D-417 slice 3 — an offer on files says files, and what starts the trigger it sets up is said in words', async ({ page }) => {
  const fx = await setup(page);
  const invoices: ArrivalOffer = { ...statements, offer_id: 'offer-invoices', turn: { session_id: 'other-chat', turn_id: 't-9' } };
  fx.offers = [statements, invoices];
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
  const card = page.locator('[data-recued-chat-route-message="answer-3b"] [data-arrival-offer="offer-statements"]');
  await expect(card.locator('.arrival-offer-text')).toHaveText(statements.text);
  await expect(card.locator('.arrival-offer-settings li')).toHaveText(['Folder: Statements']);
  await expect(card).toContainText('It starts switched off: you see what it would have done with your past files before you switch it on.');
  // A name with nothing to break at stays inside the card.
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await card.getByRole('button', { name: 'Yes, set it up', exact: true }).click();
  await expect(card.getByRole('status')).toHaveText('Set up and switched off. Its rehearsal holds 5 of your past files: '
    + 'see what it would have done with each, then switch it on there.');
  await expect(card.getByRole('link', { name: 'Rehearse it', exact: true })).toHaveAttribute('href', '#automation/triggers/trigger-statements/rehearsal');

  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  const other = page.locator('[data-arrival-offers] [data-arrival-offer="offer-invoices"]');
  await other.getByRole('button', { name: 'Never for this kind', exact: true }).click();
  await expect(other.getByRole('status')).toHaveText('Recued won’t offer this again for these files.');
  await page.goto(`${HARNESS_URL}?automation=rules#automation/triggers/trigger-statements`);
  await expect(page.getByText(/a file named like “statement #-#\.pdf” arrives by email, where # is any number or month/iu).first()).toBeVisible();
});

test('a server without offers is asked once; one that failed is asked again when the window regains focus', async ({ page }) => {
  const fx = await setup(page);
  fx.listFailure = { code: 'unknown_method', message: 'Unknown method automation.arrival_offers.list' };
  await page.clock.install();
  await page.goto(`${HARNESS_URL}?automation=rules#chat/session/${SESSION}`);
  await expect(page.locator('[data-recued-chat-route-message="answer-3b"]')).toBeVisible();
  await expect.poll(() => callsOf(fx, 'list').length).toBe(1);
  await page.clock.fastForward('01:00');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.fastForward('00:01');
  expect(callsOf(fx, 'list')).toHaveLength(1);
  await expect(page.locator('[data-arrival-offer]')).toHaveCount(0);

  // A read that failed otherwise is tried again, at most every 30 s.
  fx.listFailure = { code: 'transport', message: 'The connection dropped.' };
  await page.reload();
  await expect.poll(() => callsOf(fx, 'list').length).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.fastForward('00:01');
  expect(callsOf(fx, 'list')).toHaveLength(2);
  fx.listFailure = undefined;
  await page.clock.fastForward('00:31');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => callsOf(fx, 'list').length).toBe(3);
  await expect(page.locator('[data-recued-chat-route-message="answer-3b"] [data-arrival-offer="offer-bills"]')).toBeVisible();
});


for (const width of [390, 1280]) {
  test('Expected files on Automation and Today at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const expected: { now: number; tick?: () => Promise<void> } = { now: Date.parse('2026-04-03T12:00:00Z') };
    await setup(page, { expected });
    await page.goto(HARNESS_URL + '?automation=rules&data=today#automation');
    const panel = page.getByRole('region', { name: 'Expected files' });
    await panel.getByRole('button', { name: 'Add a file check' }).click();
    const dialog = page.getByRole('dialog', { name: 'Expect a file' });
    await dialog.getByLabel('Example file').selectOption('file:sample');
    await expect(dialog).toContainText('sales #-#.pdf');
    await expect(dialog.getByRole('combobox', { name: 'Day', exact: true })).toHaveValue('5');
    await expect(dialog.getByLabel('Due by (UTC)')).toHaveValue('17:00');
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Start checking' }).click();
    await expect(panel).toContainText('Next check');
    await expect(panel.getByRole('button', { name: 'Add a file check' })).toBeFocused();
    expected.now = Date.parse('2026-04-03T17:01:00Z');
    await expected.tick!();
    await page.goto(HARNESS_URL + '?automation=rules&data=today#today');
    await expect(panel).toContainText('Missing');
    await expect(panel).toContainText('Sales 2026-03.pdf');
    await panel.getByRole('link', { name: 'Manage in Automation' }).click();
    await panel.getByRole('button', { name: 'Stop checking' }).click();
    await page.getByRole('dialog', { name: 'Stop checking this file?' }).getByRole('button', { name: 'Stop checking' }).click();
    await expect(panel.getByRole('article')).toHaveCount(0);
  });
}

for (const width of [390, 1280]) {
  test('Expected files review CSV changes from Today at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const expected = { csv: true, now: Date.parse('2026-04-03T12:00:00Z'), tick: undefined as (() => Promise<void>) | undefined };
    await setup(page, { expected });
    await page.goto(HARNESS_URL + '?automation=rules&data=today#automation');
    const panel = page.getByRole('region', { name: 'Expected files' });
    await panel.getByRole('button', { name: 'Add a file check' }).click();
    const dialog = page.getByRole('dialog', { name: 'Expect a file' });
    await dialog.getByLabel('Example file').selectOption('file:sample');
    await dialog.getByRole('checkbox', { name: 'Check CSV contents' }).check();
    await dialog.getByRole('combobox', { name: 'Unique identifier' }).selectOption('SKU');
    await dialog.getByRole('combobox', { name: 'Report date' }).selectOption('Date');
    await dialog.getByRole('checkbox', { name: 'Stock' }).check();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Start checking' }).click();
    await expect(panel).toContainText('Compare Stock by SKU');
    expected.now = Date.parse('2026-04-03T17:01:00Z');
    await expected.tick!();
    await page.goto(HARNESS_URL + '?automation=rules&data=today#today');
    await expect(panel).toContainText('A · Stock · 8 → 0');
    await panel.getByRole('button', { name: 'Review changes' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Use as new baseline' }).click();
    await expect(panel).toHaveCount(0);
    await page.goto(HARNESS_URL + '?automation=rules&data=today#automation');
    await expect(panel).toContainText('Received');
  });
}
