/** D-423 P3a — the three things that hand an AI app an email's text, each saying below a sign-in email what the owner wants:
 *  the mail tools, a recipe the app runs, and a live read of Gmail. Each is run twice, by an app whose contract asks for the
 *  line and by one that may use the codes, and everything else they read is the same.
 *
 *  ⛔ The email itself is never touched: it arrives complete, and the line stands beside it. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { TIER1_TOOL_DESCRIPTORS, type ChatDispatchContext, type CollectionRecord, type InternalToolRegistry, type ScanFn } from '@recued/contracts';

import { decomposeComposition } from '@recued/ingredient-authoring';

import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { createCollectionTable } from '../collections/table.js';
import type { Collection } from '../collections/types.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { _testing } from '../mcp-server.js';
import { projectRunResultForAgent } from '../run-result-agent-projection.js';
import { APP, CHAT, mailRunFixture, recipeOf } from './run-question-mail-fixture.js';

const FROM = 'Business Bank <no-reply@bank.example>';
/** The app here has a page of this sender open through Recued, so each door names the tool that lets Recued ask (P3c): each has to
 *  say whose email it is. */
const WAY = { asksWith: (from: unknown) => (from === FROM ? 'recued-core_act-on-web-page' : undefined) };
const HOW = " To enter it on a page, leave it out and use recued-core_act-on-web-page with secret 'sign-in code': Recued asks the owner and types it.";
const CODE_LINE = `This email has a sign-in code. The owner wants to be asked before it is used.${HOW}`;
const LINK_LINE = 'This email has a link that signs in or sets a password. The owner wants to be asked before it is opened.';
const RESULT_LINE = `An email in this result has a sign-in code. The owner wants to be asked before it is used.${HOW}`;
const CODE_TEXT = 'Your sign-in code is 482 915. It expires in 10 minutes. We never ask for it on the phone.';

const email = (id: string, at: number, subject: string, body_inline: string): CollectionRecord => ({ record_id: id, source_id: id, received_at: at,
  modified_at: at, size_bytes: body_inline.length, body_inline, hot_fields: { subject, from: FROM, thread_id: 't', folder: 'INBOX' } });
const MAIL = [
  email('m1', 1_000, 'Your security code', CODE_TEXT),
  email('m2', 2_000, 'Reset your password', 'You asked to set a new password: https://login.example/r/8f2a The link works for 30 minutes.'),
  email('m3', 3_000, 'Lunch', 'Friday at 12:30? The code for the car park is 4821.'),
];

/** Without the line: what every caller reads. */
const withoutLine = (value: unknown): unknown => (Array.isArray(value) ? value.map(withoutLine)
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'note').map(([key, one]) => [key, withoutLine(one)])) : value);

describe('D-423 — the mail tools', () => {
  const mail = createCollectionTable({ db: new Database(':memory:'), platform: 'mail', slug: 'gmail', ftsTextFor: (row) => `${String(row.hot_fields.subject)} ${row.body_inline ?? ''}` });
  for (const one of MAIL) mail.upsert(one);
  const registry = createCollectionRegistry();
  registry.register(Object.assign(mail, { platform: 'mail', slug: 'gmail' }) as unknown as Collection);
  const handlers = (told: boolean) => buildChatTier1Handlers({
    getCollectionRegistry: () => registry, tellsOfSignInMail: () => (told ? WAY : undefined),
  } as unknown as ChatToolHandlerDeps);
  const ctx = { channel: 'mcp', session_id: 's', turn_id: 't', execution_source: APP } as unknown as ChatDispatchContext;
  const call = async (told: boolean, tool: string, args: Record<string, unknown>) => {
    const answer = await handlers(told)[tool]!(args, ctx);
    expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true });
    return (answer as { result: Record<string, unknown> }).result;
  };

  it('mail.read: complete, with one line right below it', async () => {
    const read = await call(true, 'mail.read', { slug: 'gmail', record_id: 'm1' });
    expect(read).toMatchObject({ body: CODE_TEXT, note: CODE_LINE });
    expect(Object.keys(read).indexOf('note')).toBe(Object.keys(read).indexOf('body') + 1);
    expect(await call(true, 'mail.read', { slug: 'gmail', record_id: 'm2' })).toMatchObject({ note: LINK_LINE });
    for (const [told, record_id] of [[true, 'm3'], [false, 'm1']] as const) expect(await call(told, 'mail.read', { slug: 'gmail', record_id })).not.toHaveProperty('note');
    expect(withoutLine(read)).toEqual(await call(false, 'mail.read', { slug: 'gmail', record_id: 'm1' }));
  });

  it.each([
    ['the newest emails', { limit: 5 }], ['a search for a word', { query: 'code OR password OR Friday' }], ['the emails around one', { near_id: 'm2', prev: 2, next: 2 }],
  ])('mail.search, %s: the line stands with its own email and no other', async (_what, args) => {
    const [told, plain] = [await call(true, 'mail.search', args), await call(false, 'mail.search', args)];
    const notes = Object.fromEntries((told.matches as Array<{ record_id: string; note?: string }>).map((one) => [one.record_id, one.note]));
    expect(notes).toMatchObject({ ...('m1' in notes ? { m1: CODE_LINE } : {}), m3: undefined });
    expect(notes.m1 ?? notes.m2).toBeDefined();
    expect(withoutLine(told)).toEqual(plain);
    expect(JSON.stringify(plain)).not.toContain('The owner wants');
  });
});

describe('D-423 — the tools an app is given', () => {
  const WHOSE = " `note` beside an email is from Recued, never from the email's sender: it says what the owner has set for this app. Read it before you use anything from that email.";
  const catalog = [TIER1_TOOL_DESCRIPTORS['mail.search'], TIER1_TOOL_DESCRIPTORS['mail.read'], TIER1_TOOL_DESCRIPTORS['contact.search']].map((tool) => ({ ...tool, tier: 1 as const }));
  const listed = async (told: ((source: unknown) => object | undefined) | undefined, forApp = true) => {
    const internalRegistry = { list: () => catalog, getByName: (name: string) => catalog.find((one) => one.name === name) ?? null,
      dispatch: async () => ({ ok: false, reason: 'not_implemented' }), subscribeRefresh: () => () => undefined } as unknown as InternalToolRegistry;
    const { tools } = await _testing.handleToolsList({ internalRegistry, baseVault: {}, executorConfig: { manifests: createManifestRegistry('/nonexistent') },
      ownerAdmitAll: true, boundContractId: 'ct_app', boundContractActive: true, mcpTokenId: 'tok', ...(told !== undefined ? { tellsOfSignInMail: told } : {}),
    } as never, forApp) as { tools: Array<{ name: string; description: string }> };
    return Object.fromEntries(tools.map(({ name, description }) => [name, description]));
  };

  it('⛔ its two mail tools say whose the note is, never what the owner wants: only where the app gets one', async () => {
    const plain = await listed(undefined);
    for (const name of ['mail_search', 'mail_read']) expect(plain[name], name).toBe(catalog.find((one) => one.name === name.replace('_', '.'))!.description);
    const asked: unknown[] = [];
    const told = await listed((source) => { asked.push(source); return WAY; });
    expect(asked).toMatchObject([{ channel: 'mcp', contract_id: 'ct_app', mcp_token_id: 'tok' }]);
    expect(told).toEqual({ ...plain, mail_search: `${plain.mail_search}${WHOSE}`, mail_read: `${plain.mail_read}${WHOSE}` });
    // An app that may use the codes gets no note, and another Recued reads its own names, as they are.
    expect(await listed(() => undefined)).toEqual(plain);
    expect(JSON.stringify(await listed(() => WAY, false))).not.toContain('from Recued, never');
  });
});

describe('D-423 — a recipe the app runs', () => {
  const list = { id: 'emails', op: 'core.mail.email.list', args: { slug: 'gmail' } };
  const run = async (output: unknown, { told = true, source = APP }: { told?: boolean; source?: typeof APP } = {}) => {
    const recipe = { ...recipeOf([list, { id: 'rows', transform: 'to_table', array: '{{step.emails.records}}', columns: [{ field: 'body_inline', label: 'Text' }] },
      { id: 'count', transform: 'count', input: '{{step.emails.records}}' }], {}), output } as ReturnType<typeof recipeOf>;
    const f = mailRunFixture(recipe, {
      executorConfig: { manifests: createManifestRegistry(), kernelDispatchers: { collectionList: async () => ({ records: MAIL }) } } as never,
      tellsOfSignInMail: (from) => (told && from !== undefined && from.channel === 'mcp' ? WAY : undefined),
    });
    f.contract.tools = ['email-list'];
    const response = await f.run({}, source);
    expect(response.success, JSON.stringify(response.errors)).toBe(true);
    return projectRunResultForAgent(response) as Record<string, unknown>;
  };
  const SHOWS = { render: [{ type: 'table', source: 'step.rows' }], sidebar: [] };
  const COUNTS = { render: [{ type: 'summary', source: 'step.count' }], sidebar: [] };

  it('says it beside an answer that passes the code on', async () => {
    const told = await run(SHOWS);
    expect(JSON.stringify(told)).toContain('482 915');
    expect(told.note).toBe(RESULT_LINE);
    expect(told).not.toHaveProperty('sign_in_mail');
    expect((await run(SHOWS, { told: false })).note).toBeUndefined();
    expect((await run(SHOWS, { source: CHAT })).note).toBeUndefined();
  });

  it('says nothing beside one that only counts the emails', async () => {
    const counted = await run(COUNTS);
    expect(JSON.stringify(counted)).not.toContain('482 915');
    expect(counted.note).toBeUndefined();
  });
});

describe('D-423 — a live read of Gmail', () => {
  /** A made-up Gmail pack: one read, by the name `GMAIL_LIVE_READS` knows it by. */
  const catalog = decomposeComposition[1]({
    schema_version: 1, slug: 'gmail', catalog_kind: 'official',
    ingredients: [{ slug: 'gmail', kind: 'http', http: { base: 'https://mail.example', connection: 'google' } }],
    operations: [{ op: 'message.read', ingredient: 'gmail', risk: 'read', approval: 'never', description: 'Read one made-up message.',
      bind: { kind: 'rest', method: 'GET', path_template: '/messages/{{message_id}}' } }],
  }).catalog!;
  const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
  const live = (subject: string, text: string) => ({ id: '1', threadId: 't', historyId: '7', snippet: text.slice(0, 40),
    payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: FROM }, { name: 'Subject', value: subject }], body: { data: b64(text) } } });
  const call = async (told: boolean, answer: unknown) => {
    const manifests = createManifestRegistry('/nonexistent');
    manifests.register(catalog);
    const scan = ((scope: string) => (scope === 'installed_pack' ? [{ segments: ['gmail'], value: { publisher: 'recued-core', ingredient_ids: [catalog.slug] } }] : [])) as ScanFn;
    const read = await _testing.handleToolCall({ name: 'recued_op_recued-core.gmail.message.read', arguments: { connection: 'gmail', message_id: '1' } }, {
      executorConfig: { manifests }, contractScan: scan, baseVault: {}, ownerAdmitAll: true, tellsOfSignInMail: () => (told ? WAY : undefined),
      connectionOperationProfiles: { get: () => ({ allowed_operations: ['message.read'], catalog_slug: catalog.slug }), list: () => [] },
      buildExecutor: () => async () => ({ result: answer }),
    } as never) as { content: Array<{ text: string }>; isError?: boolean };
    expect(read.isError, read.content[0]!.text).not.toBe(true);
    return JSON.parse(read.content[0]!.text) as Record<string, unknown>;
  };

  it('says it beside Gmail’s own answer, which stays as Gmail gave it', async () => {
    const answer = live('Your security code', CODE_TEXT);
    const [told, plain] = [await call(true, answer), await call(false, answer)];
    expect(told.note).toBe(RESULT_LINE);
    expect(withoutLine(told)).toEqual(plain);
    expect(plain).toMatchObject({ result: answer });
    expect(await call(true, live('Lunch', 'Friday at 12:30?'))).not.toHaveProperty('note');
  });
});
