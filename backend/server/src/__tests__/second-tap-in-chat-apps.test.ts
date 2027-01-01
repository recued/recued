/** 2026-12-26 (the owner: one rule everywhere) — an answer that allows more than this one time, or a yes to what cannot be
 *  undone, takes a second step in the chat apps too. Until then one tap in Slack, Telegram or Discord gave it, and in
 *  Teams one typed number.
 *
 *  Through the real approval, notification block, channels, app connections and tap handling, over the server's own
 *  tables: what is tapped here is what Recued really sent to the app (`createChatApp`). */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askConfirmWords, chainRecipeKeyHash, MESSENGER_PRINCIPAL_CONFIG_KEY, type BrowserPassOffer, type Checkpoint, type PreflightCheckpointContext } from '@recued/contracts';
import { buildPreflightAsk, type PreflightAsk, type PreflightAskContext } from '@recued/gateway';
import { closedUnansweredWords, createAskStore, createNotificationBlock, createNotificationSettingsStore, type Channel, type NotificationSettings, type PendingAsk, type RemotePromptRecord } from '@recued/notification';

import { buildMessengerRemoteChannels } from '../composition/bin/messenger-transport-leaves.js';
import { composeInboundAnswerDispatcher, SECOND_TAP_NOT_ASKED } from '../composition/bin/wire-inbound-answer-dispatcher.js';
import { composeDiscordPressReply } from '../composition/bin/wire-discord-press-reply.js';
import { composeSlackPressReply } from '../composition/bin/wire-slack-press-reply.js';
import { composeTelegramCallbackAck } from '../composition/bin/wire-telegram-callback-ack.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { encodePlaintextAuth } from './d-163-remote-channel-test-helpers.js';
import { createChatApp, type ChatAppName, type ShownButton, type ShownMessage } from './helpers/chat-app-stand-in.js';

const TAPPED = ['slack', 'telegram', 'discord'] as const;
const CONFIG: Record<ChatAppName, Record<string, unknown>> = {
  slack: { channel_id: 'C1' }, telegram: { chat_id: 'owner-chat' }, discord: { channel_id: '777' },
  teams: { chat_id: '19:owner@unq.gbl.spaces', [MESSENGER_PRINCIPAL_CONFIG_KEY]: 'owner' },
};
const SITE: BrowserPassOffer = { host: 'youtube.com', channel_session_id: 'chat:s',
  key: { principal: { kind: 'owner_chat' }, recipe: 'click-web-element', site: 'https://youtube.com' } };
const FILES: BrowserPassOffer = { host: 'youtube.com', channel_session_id: 'mcp:app-1', job: { channel_session_id: 'job:1', expires_at: 2 },
  key: { principal: { kind: 'ai_app', contract_id: 'ct-1' }, recipe: 'act-on-web-page', site: 'https://youtube.com',
    upload: { kind: 'folder', source: 'Videos', directory: 'Ready', revision: 'c'.repeat(64) } } };
/** As long as a host may be on a button. */
const LONG_HOST = 'accounts.a-rather-long-name.example-shop.info';
const JOB: BrowserPassOffer = { host: LONG_HOST, channel_session_id: 'mcp:app-1', job: { channel_session_id: 'job:1', expires_at: 2 },
  key: { principal: { kind: 'ai_app', contract_id: 'ct-1' }, recipe: 'click-web-element', site: `https://${LONG_HOST}` } };
const OVERRIDE = { kind: 'never_ask', ingredient_id: 'recued-core/github', operation_id: 'recued-core/github.issue.close',
  op_hash: 'a'.repeat(64), approval: 'never' } as const;

const approval = (risk_tier = 'write', offered: PreflightCheckpointContext = { browser_pass: SITE }, extra: Partial<PreflightAskContext> = {}): PreflightAsk =>
  buildPreflightAsk({
    checkpoint: { checkpoint_id: 'cp-1', run_id: 'run-1', recipe_id: 'click-web-element', gated_step_id: 'click', created_at: 1,
      step_state: { click: { input: { page: 'p1', ref: 'e4' } } },
      preflight_context: { recipe_title: 'Click a button on a page', tool_slug: 'dom-click', risk_tier, ...offered } } as Checkpoint,
    context: { recipe_id: 'click-web-element', gated_step_id: 'click', tool_slug: 'dom-click', risk_tier, ...extra },
  });

const dbs: Database.Database[] = [];
beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
afterEach(() => { vi.useRealTimers(); for (const db of dbs.splice(0)) db.close(); });
/** Long enough to have read the question. */
const read = () => { vi.advanceTimersByTime(1_000); };

/** A server with one chat app connected. `restart` is a new process over the same tables and the same chat. */
const world = async (vendor: ChatAppName) => {
  const db = new Database(':memory:'); dbs.push(db);
  const app = createChatApp(vendor);
  const connectionStore = createConnectionStore(db);
  connectionStore.upsert({ kind: 'notification', subtype: vendor, name: vendor, display_name: vendor, enrolled_at: 1, updated_at: 1,
    config_json: JSON.stringify(CONFIG[vendor]), auth_ciphertext: encodePlaintextAuth({ type: 'bearer', token: 't' }) });
  const settingsStore = createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(db, 'notification_settings'));
  await settingsStore.setChannelMode(vendor, { notification: true, approval: true });
  /** What the approval's own flow was told. */
  const given: string[] = [];
  const warned: string[] = [];
  const boot = () => {
    const channels = buildMessengerRemoteChannels({ connectionStore, transportOptions: { fetchImpl: app.fetchImpl }, db });
    const ui = { name: 'ui', capability: 'inline', owns_llm_egress: true, deliverNotify: async () => {}, deliverAsk: async () => {}, closeAsk: async () => {} } as Channel;
    const block = createNotificationBlock({ askStore: createAskStore(createSQLiteCollection<PendingAsk>(db, 'notification_asks')), settingsStore,
      channels: [ui, ...Object.values(channels)] });
    block.registerAskHandler('gateway.preflight', (_payload, answer) => { given.push(answer.option); });
    const { messengerDispatchers } = composeInboundAnswerDispatcher({ block, messengerChannels: channels, connectionEnrollment: () => 1,
      telegramAck: composeTelegramCallbackAck({ connectionStore, fetchImpl: app.fetchImpl }), slackPressReply: composeSlackPressReply({ fetchImpl: app.fetchImpl }),
      discordPressReply: composeDiscordPressReply({ fetchImpl: app.fetchImpl }),
      log: (level, message) => { if (level === 'warn') warned.push(message); } });
    return { block, arrive: (payload: unknown) => messengerDispatchers[vendor]!({ connection_name: vendor, payload }) };
  };
  let server = boot();
  const find = (label: string, on: ShownMessage): ShownButton => {
    const button = on.buttons.find((one) => one.label === label);
    if (button === undefined) throw new Error(`no button "${label}" among: ${on.buttons.map((one) => one.label).join(' | ')}`);
    return button;
  };
  return {
    app, given, warned,
    ask: (ask: PreflightAsk) => server.block.ask(ask.message, ask.options, { kind: 'gateway.preflight', payload: { checkpoint_id: 'cp-1' } }),
    restart: async () => { server = boot(); await server.block.recoverPendingAsks(); },
    inTheApp: (ask_id: string, option: string) => server.block.submitAnswer({ ask_id, option, via: 'ui' }),
    byEmail: (ask_id: string, option: string) => server.block.submitAnswer({ ask_id, option, via: 'email' }),
    onThePage: (ask_id: string, option: string) => server.block.submitAnswer({ ask_id, option, via: vendor, landing_capability: true }),
    /** It closes with no answer: a newer approval takes its place, or Recued withdraws it. */
    replace: (ask_id: string) => server.block.replaceAsk(ask_id, async () => true),
    withdraw: (ask_id: string) => server.block.cancelAsk(ask_id),
    status: async (ask_id: string) => (await server.block.getAsk(ask_id))?.status,
    labels: () => app.last().buttons.map((one) => one.label),
    /** A tap on a button. Slack opens its own window first for one that has it: it sends nothing yet. */
    tap: async (label: string, on: ShownMessage = app.last()): Promise<ShownButton['window']> => {
      const button = find(label, on);
      if (button.window !== undefined) return button.window;
      await server.arrive(app.pressOf(on, button.payload));
      return undefined;
    },
    /** "Confirm" in Slack's window. */
    confirmWindow: (label: string, on: ShownMessage = app.last()) => server.arrive(app.pressOf(on, find(label, on).payload)),
    /** A message as one of before this change: its buttons carry the answer alone, and Slack opens no window. */
    asBefore: (on: ShownMessage = app.last()) => {
      on.buttons = on.buttons.map(({ label, payload }) => ({ label, payload: payload.replace(/^\|/, ''), red: false }));
    },
    type: (text: string) => server.arrive(app.typed(text)),
    /** A new process that knows no message of before, and sends none again. */
    forget: async () => {
      const kept = createSQLiteCollection<RemotePromptRecord>(db, 'messenger_prompt_records');
      for (const { key } of await kept.listByPrefix(`${vendor}:`)) await kept.delete(key);
      server = boot();
    },
    /** What a version before this change kept beside its message: the answers alone, without what to ask. */
    keptAsBefore: async () => {
      const kept = createSQLiteCollection<RemotePromptRecord>(db, 'messenger_prompt_records');
      for (const { key, value: { title: _title, ...value } } of await kept.listByPrefix(`${vendor}:`)) {
        await kept.set(key, { ...value, options: value.options.map(({ id, label }) => ({ id, label })) });
      }
      server = boot();
      await server.block.recoverPendingAsks();
    },
  };
};
const ALWAYS = 'Always allow on youtube.com';
const LASTS = 'This allows more than this one time. Confirm only if you mean it.';

describe.each(['telegram', 'discord'] as const)('%s: an answer that lasts', (vendor) => {
  it('the first tap asks, in the same message, with what it asked before still above; the second one gives it', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    const before = { ...w.app.last() };
    await w.tap(ALWAYS);
    expect(w.given).toEqual([]);
    expect(await w.status(ask_id)).toBe('open');
    expect(w.app.told).toEqual([]);
    expect(w.app.messages).toHaveLength(1);
    expect(w.app.last().text).toBe(`${before.text}\n\nYou chose "${ALWAYS}". ${LASTS}`);
    expect(w.app.last().buttons.map(({ label, red }) => [label, red])).toEqual([[`Confirm: ${ALWAYS}`, true], ['Back', false]]);
    read();
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual(['allow_site_always']);
    expect(await w.status(ask_id)).toBe('handled');
    expect(w.app.last().buttons).toEqual([]);
    expect(w.app.last().text).toContain(`Answered: ${ALWAYS}.`);
    // The question went with its buttons.
    expect(w.app.last().text).not.toContain(LASTS);
  });

  it('"Back" shows the message as it was, and its answers still work', async () => {
    const w = await world(vendor);
    await w.ask(approval());
    const { text, buttons } = w.app.last();
    await w.tap(ALWAYS);
    read();
    await w.tap('Back');
    expect(w.app.last()).toMatchObject({ text, buttons });
    expect(w.given).toEqual([]);
    await w.tap('Approve');
    expect(w.given).toEqual(['approve']);
  });

  it('⛔ a double tap is one act: a second tap counts only once the question can have been read', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    await w.tap(ALWAYS);
    vi.advanceTimersByTime(999);
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual([]);
    expect(await w.status(ask_id)).toBe('open');
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
    read();
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual(['allow_site_always']);
  });
});

describe.each(TAPPED)('%s: two taps on the first button', (vendor) => {
  it('sent before the app has shown the question, ask once', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    w.asBefore();
    const first = { ...w.app.last() };
    await w.tap(ALWAYS);
    read();
    await w.tap(ALWAYS, first);
    expect(w.app.messages).toHaveLength(1);
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
    expect(w.given).toEqual([]);
    expect(w.app.told).toEqual([]);
    expect(await w.status(ask_id)).toBe('open');
  });
});

describe('Slack: an answer that lasts', () => {
  it('Slack asks by itself, and Recued hears of it only after "Confirm"', async () => {
    const w = await world('slack');
    const { ask_id } = await w.ask(approval());
    expect(await w.tap(ALWAYS)).toEqual({ title: `${ALWAYS}?`, text: LASTS });
    expect(await w.status(ask_id)).toBe('open');
    await w.confirmWindow(ALWAYS);
    expect(w.given).toEqual(['allow_site_always']);
    expect(w.app.last()).toMatchObject({ buttons: [], text: expect.stringContaining(`Answered: ${ALWAYS}.`) as string });
  });

  it('only such an answer has that window', async () => {
    const w = await world('slack');
    await w.ask(approval());
    expect(w.app.last().buttons.filter((one) => one.window !== undefined).map((one) => one.label))
      .toEqual(['Allow on youtube.com for this session', ALWAYS, 'Don’t ask about browser actions in this chat']);
    await w.tap('Approve');
    expect(w.given).toEqual(['approve']);
  });
});

describe.each(TAPPED)('%s', (vendor) => {
  it.each([['Approve', 'approve'], ['Deny', 'deny']] as const)('"%s" just this once is one tap', async (label, option) => {
    const w = await world(vendor);
    await w.ask(approval());
    await w.tap(label);
    expect(w.given).toEqual([option]);
  });

  it('what can’t always be undone takes a second step to approve, and none to deny', async () => {
    const yes = await world(vendor);
    await yes.ask(approval('destructive', {}));
    const window = await yes.tap('Approve');
    expect(yes.given).toEqual([]);
    const words = 'This can’t always be undone. Confirm only if you mean it.';
    if (vendor === 'slack') {
      expect(window).toEqual({ title: 'Approve?', text: words });
      await yes.confirmWindow('Approve');
    } else {
      expect(yes.app.last().text).toContain(`You chose "Approve". ${words}`);
      read();
      await yes.tap('Confirm: Approve');
    }
    expect(yes.given).toEqual(['approve']);
    const no = await world(vendor);
    await no.ask(approval('destructive', {}));
    await no.tap('Deny');
    expect(no.given).toEqual(['deny']);
  });

  it('⛔ a message sent before this change follows the rule too', async () => {
    const w = await world(vendor);
    await w.ask(approval());
    w.asBefore();
    await w.tap(ALWAYS);
    expect(w.given).toEqual([]);
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
    read();
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual(['allow_site_always']);
  });

  it('holds across a restart: before the first tap, and between the two', async () => {
    const w = await world(vendor);
    await w.ask(approval());
    const { text } = w.app.last();
    w.asBefore();
    await w.restart();
    await w.tap(ALWAYS);
    expect(w.app.last().text).toBe(`${text}\n\nYou chose "${ALWAYS}". ${LASTS}`);
    await w.restart();
    expect(w.app.messages).toHaveLength(1);
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual(['allow_site_always']);
    expect(w.app.last()).toMatchObject({ buttons: [], text: expect.stringContaining(`Answered: ${ALWAYS}.`) as string });
    expect(w.app.last().text).not.toContain(LASTS);
  });

  it('answered in the app between the two taps: the message says so, and the second tap changes nothing', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    w.asBefore();
    await w.tap(ALWAYS);
    const asked = { ...w.app.last() };
    await w.inTheApp(ask_id, 'deny');
    expect(w.app.last()).toMatchObject({ buttons: [], text: expect.stringContaining('Denied.') as string });
    read();
    // The owner's phone still shows the question.
    await w.tap(`Confirm: ${ALWAYS}`, asked);
    await w.tap('Back', asked);
    expect(w.given).toEqual(['deny']);
    expect(w.app.last().text).toContain('Denied.');
    expect(w.app.messages).toHaveLength(1);
  });

  it('an approval longer than the app takes: what is asked still stands whole at its end', async () => {
    const w = await world(vendor);
    const ask = approval();
    const { text } = ask.message.plain!;
    await w.ask({ ...ask, message: { ...ask.message, plain: { ...ask.message.plain!, text: `${text}\n${'A long line of what it would send. '.repeat(200)}` } } });
    w.asBefore();
    await w.tap(ALWAYS);
    expect(w.app.messages).toHaveLength(1);
    expect(w.app.last().text.length).toBeLessThanOrEqual({ slack: 3000, telegram: 4096, discord: 2000 }[vendor]);
    expect(w.app.last().text).toContain('characters trimmed to fit');
    expect(w.app.last().text.endsWith(`\n\nYou chose "${ALWAYS}". ${LASTS}`)).toBe(true);
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
  });

  it('an answer whose words fill the button: the question names it whole, and its button says "Confirm"', async () => {
    const w = await world(vendor);
    await w.ask(approval('write', { browser_pass: JOB }));
    w.asBefore();
    const label = `Allow on ${LONG_HOST} until this job ends`;
    await w.tap(label);
    expect(w.app.last().text.endsWith(`You chose "${label}". ${LASTS}`)).toBe(true);
    // Telegram states no limit for a button's words.
    expect(w.labels()).toEqual([vendor === 'telegram' ? `Confirm: ${label}` : 'Confirm', 'Back']);
    read();
    await w.tap(w.labels()[0]!);
    expect(w.given).toEqual(['allow_site_job']);
  });

  it('⛔ a tap of a message that nothing is known of any more gives no answer', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    w.asBefore();
    await w.forget();
    await w.tap(ALWAYS);
    expect(w.given).toEqual([]);
    expect(await w.status(ask_id)).toBe('open');
    expect(w.app.messages).toHaveLength(1);
    expect(w.warned).toHaveLength(1);
    // The other answers need no question.
    await w.tap('Approve');
    expect(w.given).toEqual(['approve']);
  });

  it('the page behind the message’s link has asked by itself: its answer is taken', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    expect(await w.onThePage(ask_id, 'allow_site_always')).toBe('answered');
    expect(w.given).toEqual(['allow_site_always']);
  });

  it.each(['inTheApp', 'byEmail'] as const)('%s: that answer was asked about already, or typed, and is taken', async (from) => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval('destructive', {}));
    expect(await w[from](ask_id, 'approve')).toBe('answered');
    expect(w.given).toEqual(['approve']);
    expect(w.app.last()).toMatchObject({ buttons: [], text: expect.stringContaining('Approved.') as string });
  });

  it('a message that can no longer be edited: the question comes beneath it, whole, and takes its place', async () => {
    const w = await world(vendor);
    await w.ask(approval());
    w.asBefore();
    const [first] = w.app.messages;
    w.app.refuse.edits = true;
    await w.tap(ALWAYS);
    expect(w.app.messages).toHaveLength(2);
    expect(w.app.last()).toMatchObject({ text: `${first!.text}\n\nYou chose "${ALWAYS}". ${LASTS}`, edits: 0 });
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
    w.app.refuse.edits = false;
    await w.restart();
    await w.tap(`Confirm: ${ALWAYS}`);
    expect(w.given).toEqual(['allow_site_always']);
    expect(w.app.last().text).toContain(`Answered: ${ALWAYS}.`);
  });

  it('⛔ a question that cannot be shown gives no answer, and the tap is told so', async () => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    w.asBefore();
    w.app.refuse.all = true;
    await w.tap(ALWAYS);
    expect(w.given).toEqual([]);
    expect(await w.status(ask_id)).toBe('open');
    expect(w.app.told).toEqual([SECOND_TAP_NOT_ASKED]);
    expect(w.warned).toHaveLength(1);
    // The next tap asks again.
    w.app.refuse.all = false;
    await w.tap(ALWAYS);
    expect(w.labels()).toEqual([`Confirm: ${ALWAYS}`, 'Back']);
    expect(w.app.told).toHaveLength(1);
  });

  it.each([
    ['a newer approval took its place', 'replace', closedUnansweredWords({ replaced: true })],
    ['it was withdrawn', 'withdraw', closedUnansweredWords({})],
  ] as const)('a button the app did not let Recued take off, once %s: the tap changes nothing, and is told so', async (_why, closes, words) => {
    const w = await world(vendor);
    const { ask_id } = await w.ask(approval());
    w.app.refuse.edits = true;
    await w[closes](ask_id);
    await w.tap('Approve');
    expect(w.given).toEqual([]);
    expect(w.app.told).toEqual([words]);
    expect(w.app.messages).toHaveLength(1);
  });
});

/** Every answer beside Approve and Deny that a held call can offer (`held-answers-second-click`, of the gateway). */
const OFFERS: Record<string, PreflightAsk> = {
  'this session': approval('write', {}, { session_grant: { ttl_ms: 3_600_000, max_uses: 5, risk_tier: 'write' } }),
  'a web site': approval('write', { browser_pass: SITE }),
  'files for a web site': approval('write', { browser_pass: FILES }),
  'a chat': approval('write', { kind_grant: { channel: 'chat', actor: 'user_self', channel_session_id: 'chat:s', ingredient_slug: 'dom-click',
    operation_id: 'dom-click', risk_tier: 'write', name: 'Click a button', ttl_ms: 3_600_000, max_uses: 100 } }),
  'a trigger': approval('write', { trigger_preapproval: { trigger: { kind: 'prompt_schedule', schedule_id: 'sched-1' }, recipe_id: 'click-web-element',
    recipe_sha256: 'a'.repeat(64), op: 'dom-click' } }),
  'a learned rule': approval('write', { chain_rule_offer: { key_hash: chainRecipeKeyHash({ recipe_id: 'answer-customers', started: 'reactive' }),
    recipe: { recipe_id: 'answer-customers', started: 'reactive' }, signature_hashes: ['b'.repeat(64)], per_address: true } }),
  'the operation’s setting': approval('write', {}, { owner_override_offer: { ...OVERRIDE } }),
  'the operation’s setting, relaxed': approval('write', {}, { owner_override_offer: { ...OVERRIDE, kind: 'relax_to_ask', approval: 'ask' } }),
};
const lasting = Object.entries(OFFERS).flatMap(([name, ask]) => ask.options
  .filter((option) => askConfirmWords({ ...ask.message, options: ask.options }, option) !== undefined)
  .map((option) => ({ name, ask, ...option })));

describe('every lasting answer Recued really offers', () => {
  it('is among them', () => {
    expect(new Set(lasting.map(({ id }) => id))).toEqual(new Set(['allow_session', 'allow_site_session', 'allow_site_always', 'allow_request',
      'allow_upload_job', 'allow_upload_folder', 'allow_upload_any', 'allow_kind', 'allow_trigger', 'allow_learned', 'approve_never_ask_op', 'approve_relax_to_ask']));
  });

  it.each(TAPPED.flatMap((vendor) => lasting.map((one) => ({ vendor, ...one }))))('$vendor · $name · $label', async ({ vendor, ask, id, label }) => {
    const w = await world(vendor);
    await w.ask(ask);
    const { text } = w.app.last();
    w.asBefore();
    await w.tap(label);
    expect(w.given).toEqual([]);
    expect(w.labels()).toEqual([`Confirm: ${label}`, 'Back']);
    read();
    await w.tap('Back');
    expect(w.app.last().text).toBe(text);
    const window = await w.tap(label);
    if (vendor === 'slack') {
      // Slack's limits: a title of 100 characters, a text of 300.
      expect(window!.title.length).toBeLessThanOrEqual(100);
      expect(window!.text.length).toBeLessThanOrEqual(300);
      await w.confirmWindow(label);
    } else {
      read();
      await w.tap(`Confirm: ${label}`);
    }
    expect(w.given).toEqual([id]);
  });
});

describe('Teams, where the answer is typed', () => {
  it('a number answers what one tap may; what lasts is listed to be typed out, and has none', async () => {
    const w = await world('teams');
    await w.ask(approval());
    expect(w.app.last().text).toContain(['Reply with: 1 = Approve, 2 = Deny', 'Or with one of these, word for word:',
      'Allow on youtube.com for this session', ALWAYS, 'Don’t ask about browser actions in this chat'].join('\n'));
    await w.type('2');
    expect(w.given).toEqual(['deny']);
  });

  it.each([['Approve', 'approve'], ['1', 'approve'], [ALWAYS.toLowerCase(), 'allow_site_always'],
    // As a keyboard writes it.
    ["Don't ask about browser actions in this chat", 'allow_request']])('"%s"', async (text, option) => {
    const w = await world('teams');
    await w.ask(approval());
    await w.type(text);
    expect(w.given).toEqual([option]);
    expect(w.app.messages).toHaveLength(1);
  });

  it('an answer with a dot between its words is typed with a dash, or with nothing', async () => {
    for (const text of ['Advanced - Always allow uploads of any readable file', 'advanced always allow uploads of any readable file']) {
      const w = await world('teams');
      await w.ask(approval('write', { browser_pass: FILES }));
      await w.type(text);
      expect(w.given).toEqual(['allow_upload_any']);
    }
  });

  it('⛔ a number that was never shown answers nothing', async () => {
    const w = await world('teams');
    const { ask_id } = await w.ask(approval());
    for (const text of ['3', '4', '5']) await w.type(text);
    expect(await w.status(ask_id)).toBe('open');
  });

  it('what cannot be undone is approved by its word, never by a number', async () => {
    const w = await world('teams');
    await w.ask(approval('destructive', {}));
    expect(w.app.last().text).toContain('Reply with: 1 = Deny\nOr with one of these, word for word:\nApprove');
    await w.type('approve');
    expect(w.given).toEqual(['approve']);
  });

  it('⛔ a message sent before this change numbered them all: such a number is told how to confirm, and the others still answer', async () => {
    const w = await world('teams');
    await w.ask(approval());
    await w.keptAsBefore();
    await w.type('3');
    expect(w.given).toEqual([]);
    expect(w.app.last().text).toBe(`${LASTS}\n\nTo confirm, type: ${ALWAYS}`);
    await w.type(ALWAYS);
    expect(w.given).toEqual(['allow_site_always']);
  });

  it('…and its number for Deny', async () => {
    const w = await world('teams');
    await w.ask(approval());
    await w.keptAsBefore();
    await w.type('5');
    expect(w.given).toEqual(['deny']);
  });
});
