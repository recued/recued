import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { expect, test, type Page } from '@playwright/test';
import { openChatHistory } from './helpers/chat-history.js';

declare global { interface Window {
  __voiceLeaveFixture: {
    attempts: Array<{ granted: boolean; started: boolean; stopped: boolean }>;
    allow: (attempt: number) => void;
    refuse: (attempt: number) => void;
    holdStop: (attempt: number) => void;
    finishStop: (attempt: number, empty?: boolean) => void;
    failStop: (attempt: number) => void;
  };
  __repairChatDrafts: () => Promise<void>;
  __refreshChatDrafts: () => Promise<void>;
  __sendChatDraft: (message: string) => Promise<void>;
  __publishChatDraftEvent: (event: Record<string, unknown>) => void;
  __draftVoiceFixture: {
    attempts: Array<{ stopped: boolean; cancelled: boolean }>;
    allow: (attempt: number) => void;
    refuse: (attempt: number) => void;
    fail: (attempt: number) => void;
    holdStop: (attempt: number) => void;
    finishStop: (attempt: number) => void;
    failStop: (attempt: number) => void;
  };
  __draftUploadFixture: {
    attempts: Array<{ filename: string; destroyed: boolean }>;
    progress: (attempt: number, sent: number) => void;
    finish: (attempt: number, fileId: string) => void;
    fail: (attempt: number) => void;
  };
} }

// Real Chat UI, local RPC fixtures. No paired server, providers or production
// bundle is needed to exercise composer ownership and browser navigation.
const root = resolve(import.meta.dirname, '../../..');
const origin = HARNESS_ORIGIN;
const input = (page: Page) => page.locator('[data-recued-chat-route-input]');
const voiceControl = (page: Page) => page.locator('[data-recued-chat-route-voice]:not([data-recued-chat-route-voice="discard"])');
const tabToVoiceDismiss = async (page: Page, browserName: string, name = 'Discard recording') => {
  const dismiss = page.getByRole('button', { name, exact: true });
  await expect(voiceControl(page)).toBeFocused();
  await page.keyboard.press('Tab');
  // WebKit can reserve plain Tab for text fields; Option+Tab includes buttons.
  if (browserName === 'webkit' && !await dismiss.evaluate(button => button === document.activeElement)) {
    await voiceControl(page).focus();
    await page.keyboard.press('Alt+Tab');
  }
  await expect(dismiss).toBeFocused();
  return dismiss;
};
const selected = { file_id: 'file:quote', filename: 'Quote.pdf', media_class: 'document',
  mime_type: 'application/pdf', size: 10, selection_revision: 'a'.repeat(64) };
let bundle: string;
let tokens: string;
// The UI and attachment controller are real. A fixture upload engine gives
// both route-only and full-shell cases control over completion and late events.
const uploadFixturePlugin: Plugin = { name: 'draft-upload-fixture', setup(builder) {
  builder.onLoad({ filter: /[\\/]upload[\\/]engine\.(?:js|ts)$/ }, () => ({ contents: `
    const attempts = [];
    window.__draftUploadFixture = { attempts,
      progress: (n, sent) => attempts[n].listener?.({ sent, total: 10 }),
      finish: (n, fileId) => attempts[n].listener?.({ sent: 10, total: 10, recordId: fileId }),
      fail: n => attempts[n].listener?.({ sent: 0, total: 10, error: 'Connection lost' }) };
    export const createUploadEngine = () => {
      const attempt = { filename: '', destroyed: false, listener: undefined }; attempts.push(attempt);
      return { start: file => { attempt.filename = file.name; }, cancel() {},
        on: (_, listener) => { attempt.listener = listener; return () => {}; },
        destroy: () => { attempt.destroyed = true; } };
    };
  `, loader: 'js' }));
} };
test.beforeAll(async () => {
  tokens = await readFile(resolve(root, 'packages/ui-shared/src/theme/tokens.css'), 'utf8');
  const result = await build({
    stdin: { resolveDir: root, contents: `
      import { bootstrapChatRoute, CHAT_ROUTE_STYLES } from './apps/webclient/src/chat/bootstrap-chat-route.ts';
      const style = document.createElement('style'); style.textContent = CHAT_ROUTE_STYLES; document.head.append(style);
      const conn = async (method, args) => {
        const response = await fetch('/chat-drafts-rpc', { method: 'POST', body: JSON.stringify({ method, args }) });
        const { result, error } = await response.json(); if (error) throw new Error(error); return result;
      };
      const listeners = new Map();
      window.__publishChatDraftEvent = event => { for (const handler of listeners.get(event.kind) ?? []) handler(event); };
      const create = (sessionId, recovery) => bootstrapChatRoute({
        root: document.getElementById('app'), conn,
        subscribe: (kind, handler) => {
          const handlers = listeners.get(kind) ?? new Set(); listeners.set(kind, handlers); handlers.add(handler);
          return () => handlers.delete(handler);
        },
        ...(sessionId ? { initialSessionId: sessionId } : { initialLanding: 'new' }),
        initialRecoveryDraft: recovery,
        uploadCallers: {}, uploadConnect: async () => { throw new Error('The upload engine is fixture-owned.'); },
        voiceCapture: new URL(location.href).searchParams.get('voice') === 'true' ? captureVoice : null,
        ...(new URL(location.href).searchParams.get('picker') === 'menu'
          ? { fileListCaller: async () => ({ files: [] }) } : {}),
        fileSelectionCaller: args => conn('file.attachment.select', args),
        filePreviewCallers: { preview: args => conn('file.preview', args), read: args => conn('file.read', args) },
        onAddressChange: hash => history.pushState(null, '', hash) });
      const voiceAttempts = [];
      const voiceControls = [];
      window.__draftVoiceFixture = { attempts: voiceAttempts,
        allow: n => voiceControls[n].allow(), refuse: n => voiceControls[n].refuse(),
        fail: n => voiceControls[n].fail(), holdStop: n => voiceControls[n].holdStop(),
        finishStop: n => voiceControls[n].finishStop(), failStop: n => voiceControls[n].failStop() };
      const captureVoice = onError => new Promise((resolve, reject) => {
        const attempt = { stopped: false, cancelled: false }; voiceAttempts.push(attempt);
        const recording = { blob: new Blob(['voice']), filename: 'Voice.webm', mime_type: 'audio/webm' };
        let holdStop = false, finishStop, failStop;
        voiceControls.push({
          holdStop: () => { holdStop = true; },
          finishStop: () => finishStop(recording),
          failStop: () => failStop(new Error('The recorder failed to stop.')),
          allow: () => resolve({
            stop: async () => {
              attempt.stopped = true;
              return holdStop ? new Promise((resolve, reject) => { finishStop = resolve; failStop = reject; }) : recording;
            },
            cancel: () => { attempt.cancelled = true; } }),
          refuse: () => reject(Object.assign(new Error('Microphone refused'), { name: 'NotAllowedError' })),
          fail: () => onError?.() });
      });
      let route = create('a', { text: '', protected: true, modelSourceId: null, attachments: [${JSON.stringify(selected)}] });
      window.__refreshChatDrafts = () => route.refresh();
      window.__sendChatDraft = message => route.sendMessage(message);
      window.__repairChatDrafts = async () => {
        const recovery = route.getRecoveryDraft(); const sessionId = route.getThread().session?.id;
        route.dispose(); route = create(sessionId, recovery); await route.whenLoaded();
      };
      await route.whenLoaded(); document.body.dataset.ready = 'true';
    ` },
    plugins: [uploadFixturePlugin],
    bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'],
    tsconfig: resolve(root, 'apps/webclient/tsconfig.json'), logLevel: 'silent',
  });
  bundle = result.outputFiles[0]!.text;
});

const setup = async (page: Page, picker: 'direct' | 'menu' = 'direct', voice = false, prefs: Record<string, unknown> = {}) => {
  const sends: Array<Record<string, unknown>> = [];
  const deletes: string[] = [];
  const held = new Map<string, () => void>();
  const gates = new Map<string, Promise<void>>();
  const fail = new Set<string>();
  const deleted = new Set<string>();
  const sendAck: { status?: string } = {};
  const hold = (key: string) => gates.set(key, new Promise(resolve => { held.set(key, resolve); }));
  const release = (key: string) => { held.get(key)?.(); held.delete(key); gates.delete(key); };
  const session = (id: string) => ({ id, title: `Conversation ${id}`, archived: false,
    created_at: 1, last_active_at: 2, picker_state: { current: 'self' },
    model_routing: { current: 'byok', provider: 'local', model_id: 'fixture', overridden: false } });
  await page.route('**/chat-drafts-rpc', async route => {
    const { method, args = {} } = route.request().postDataJSON();
    const key = method === 'chat.session.get' ? `open:${args.session_id}` : method;
    if (method === 'chat.send') sends.push(args);
    if (method === 'chat.session.delete') deletes.push(args.session_id);
    await gates.get(key);
    const error = fail.delete(key) ? 'The fixture connection was interrupted.' : undefined;
    let result: unknown = {};
    if (method === 'chat.session.delete' && !error) deleted.add(args.session_id);
    if (method === 'chat.sessions.list') result = { sessions: ['a', 'b', 'c'].filter(id => !deleted.has(id)).map(id => ({ ...session(id), message_count: 1 })) };
    if (method === 'chat.session.get') result = { ...session(args.session_id), plans: [], quoted_replies_available: true,
      messages: [{ id: `question-${args.session_id}`, session_id: args.session_id, role: 'assistant', contributor: 'model',
        content: `Question in ${args.session_id}`, target_server: 'self', ts: 1,
        picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: 'fixture', instance_id: 'drafts' } },
        model_used: { provider: 'local', model_id: 'fixture' } }] };
    if (method === 'server.getLLMConfig') result = { config: {
      slot_1: { provider: 'anthropic', model: 'fixture', has_key: true },
      ...(voice ? { transcription_slot: { provider: 'openai', model: 'fixture', has_key: true } } : {}),
    } };
    if (method === 'chat.default_model_pref.get') result = { source_id: null, updated_at: 1 };
    if (method === 'prefs.get') result = { prefs };
    if (method === 'file.attachment.select') result = selected;
    if (method === 'file.preview') result = { record_id: args.record_id, filename: 'Quote.pdf', mime_type: 'application/pdf',
      transient: false, can_download: false, unavailable_reason: 'No preview bytes in this fixture.' };
    if (method === 'chat.send') result = { turn_id: `turn-${sends.length}`, ...sendAck };
    if (method === 'chat.session.create') result = { session_id: 'draft-created' };
    await route.fulfill({ json: error ? { error } : { result } });
  });
  await page.route('**/chat-drafts.js', route => route.fulfill({ contentType: 'text/javascript', body: bundle }));
  await page.route('**/chat-drafts.html*', route => route.fulfill({ contentType: 'text/html', body:
    `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${tokens}
      body{margin:0}#app{height:100dvh}</style></head><body><main id="app"></main><script type="module" src="/chat-drafts.js"></script></body></html>` }));
  await page.goto(`${origin}/chat-drafts.html?picker=${picker}&voice=${voice}#chat/session/a`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const open = async (id: string) => {
    await openChatHistory(page);
    await page.locator(`[data-recued-chat-route-session-row="${id}"]`).click();
  };
  return { sends, deletes, hold, release, fail, open, sendAck };
};

/** Writing, attaching a file, recording, switching chats and sending, walked through once at a phone's size and at a desktop's: a control
 *  that one size hides or blocks shows here. */
for (const width of [1280, 390]) {
  test(`keeps a selected file and recorded note for explicit Send at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const f = await setup(page, 'direct', true);
    const mic = voiceControl(page);
    await mic.focus(); await page.keyboard.press('Enter');
    await page.evaluate(() => window.__draftVoiceFixture.allow(0));
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
    const stopLabel = await mic.getAttribute('aria-label');
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(1);
    await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:note'));
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
    expect(f.sends).toHaveLength(0);
    expect(stopLabel).toBe('Stop recording and attach');
    await expect(mic).toBeFocused();
    await page.locator('[data-recued-chat-route-send]').click();
    await expect.poll(() => f.sends.length).toBe(1);
    expect(f.sends[0]).toMatchObject({ session_id: 'a', message: '', attachments: [
      { file_id: selected.file_id, selection_revision: selected.selection_revision },
      { file_id: 'file:note', media_class: 'voice' },
    ] });
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  });
}

for (const width of [1280, 390]) {
  test(`separate drafts retain replies and files and survive a rejected send at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const f = await setup(page);
    await input(page).fill('First draft');
    await page.locator('[data-chat-reply-action="question-a"]').click();
    await f.open('b');
    await expect(input(page)).toHaveValue('');
    await expect(page.locator('[data-chat-reply-draft]')).toHaveCount(0);
    await input(page).fill('Second draft');
    await f.open('a');
    await expect(input(page)).toHaveValue('First draft');
    await expect(page.locator('[data-chat-reply-draft="question-a"]')).toBeVisible();
    await expect(page.getByText('Quote.pdf', { exact: true })).toBeVisible();
    f.fail.add('chat.send');
    await page.locator('[data-recued-chat-route-send]').click();
    await expect(page.locator('[data-recued-chat-route-send]')).toBeEnabled();
    await expect(input(page)).toHaveValue('First draft');
    await f.open('b'); await expect(input(page)).toHaveValue('Second draft');
    await f.open('a'); await expect(input(page)).toHaveValue('First draft');
    await page.locator('[data-recued-chat-route-send]').click();
    await expect(input(page)).toHaveValue('');
    expect(f.sends).toHaveLength(2);
    expect(f.sends[1]).toEqual(f.sends[0]);
    expect(f.sends[1]).toMatchObject({ session_id: 'a', reply_to_message_id: 'question-a',
      attachments: [{ file_id: selected.file_id, selection_revision: selected.selection_revision }] });
    await f.open('b'); await expect(input(page)).toHaveValue('Second draft');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

/** What a unit test cannot see, at one size each: real focus and the caret, the file picker, leave-page prompts. Chat's rules (what is kept,
 *  sent and deleted, what each message says) belong in its unit tests (`d-174-p2-contracts-chat-route.test.ts`, `composer-attachments.test.ts`
 *  and `d-262-chat-voice-composer.test.ts` in `src/__tests__/`): add a test here only for something no unit test can catch. */
for (const { width, cancelPhase } of [
  { width: 1280, cancelPhase: 'opening' },
  { width: 390, cancelPhase: 'recording' },
] as const) {
  test(`keeps earlier draft audio when cancelling a newer ${cancelPhase} attempt at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 });
    const f = await setup(page, 'direct', true);
    const mic = voiceControl(page);
    await input(page).fill('Keep a');
    await mic.click();
    await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
    await mic.click();
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
    await f.open('b'); await expect(page).toHaveURL(/#chat\/session\/b$/);
    await input(page).fill('Keep b');
    await mic.focus(); await page.keyboard.press('Enter');
    if (cancelPhase === 'recording') await page.evaluate(() => window.__draftVoiceFixture.allow(1));
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', cancelPhase);
    await tabToVoiceDismiss(page, browserName, cancelPhase === 'opening' ? 'Cancel recording request' : 'Discard recording');
    await page.keyboard.press('Space');
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
    await expect(mic).toBeFocused();
    await input(page).focus();
    await input(page).evaluate(element => (element as HTMLTextAreaElement).setSelectionRange(1, 4));
    await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
    await expect.poll(() => page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(1);
    if (cancelPhase === 'opening') await page.evaluate(() => window.__draftVoiceFixture.allow(1));
    await page.evaluate(() => window.__draftVoiceFixture.fail(1));
    await expect.poll(() => page.evaluate(() => window.__draftVoiceFixture.attempts[1]?.cancelled)).toBe(true);
    await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:earlier-voice'));
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue('Keep b');
    expect(await input(page).evaluate(element => {
      const field = element as HTMLTextAreaElement; return [field.selectionStart, field.selectionEnd];
    })).toEqual([1, 4]);
    await expect(page.locator('[data-recued-chat-route-attachments]')).toHaveCount(0);
    await expect(page.locator('[data-recued-chat-route-voice-error]')).toHaveCount(0);
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
    await f.open('a'); await expect(page).toHaveURL(/#chat\/session\/a$/);
    await expect(input(page)).toHaveValue('Keep a');
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
    await expect(page.getByText('Voice.webm', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.__draftVoiceFixture.attempts)).toEqual([
      { stopped: true, cancelled: false }, { stopped: false, cancelled: true },
    ]);
    expect(f.sends).toHaveLength(0);
  });
}

for (const { width, destination, choice } of [
  { width: 1280, destination: 'Open chat', choice: 'keep' },
  { width: 1280, destination: 'Open chat', choice: 'discard' },
  { width: 390, destination: 'New chat', choice: 'prompt' },
] as const) {
  test(`keeps ${choice} focused through attached voice updates before ${destination} at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 });
    const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
    await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
    await expect(page).toHaveURL(/#chat\/new$/);
    const mic = voiceControl(page);
    await mic.click();
    await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
    if (destination === 'Open chat') {
      // Opening another chat guards a live capture. An earlier stopped
      // note can finish and upload while that decision remains open.
      await mic.click(); await page.evaluate(() => window.__draftVoiceFixture.allow(1));
      await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
      await f.open('b');
    } else {
      await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
    }
    const guard = page.locator('[data-recued-chat-route-history-draft-guard]');
    await expect(guard).toBeFocused();
    const discardLabel = destination === 'New chat' ? 'Throw it away and start a new one' : 'Throw it away and open';
    let focused = guard;
    const buttons = choice === 'prompt' ? [] : choice === 'keep' ? ['Keep writing'] : ['Keep writing', discardLabel];
    for (const name of buttons) {
      const next = guard.getByRole('button', { name, exact: true });
      await page.keyboard.press('Tab');
      if (browserName === 'webkit' && !await next.evaluate(button => button === document.activeElement)) {
        await focused.focus(); await page.keyboard.press('Alt+Tab');
      }
      await expect(next).toBeFocused(); focused = next;
    }
    await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
    await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
    await expect(focused).toBeFocused();
    await page.evaluate(() => window.__draftUploadFixture.progress(0, 3));
    await expect(focused).toBeFocused();
    await page.evaluate(() => {
      window.__draftUploadFixture.finish(0, 'file:guarded-note');
    });
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
    await expect(focused).toBeFocused(); expect(f.sends).toHaveLength(0);
    const key = choice === 'prompt'
      ? 'Escape' : choice === 'discard' ? 'Space' : 'Enter';
    await page.keyboard.press(key);
    await expect(guard).toHaveCount(0);
    await expect(page).toHaveURL(choice === 'discard' && destination === 'Open chat' ? /#chat\/session\/b$/ : /#chat\/new$/);
    await expect(choice === 'discard' && destination === 'Open chat'
      ? page.locator('[data-recued-chat-route-thread-title]') : input(page)).toBeFocused();
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(choice === 'discard' ? 0 : 1);
    if (choice !== 'discard') {
      await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
    }
    if (destination === 'Open chat') {
      expect(await page.evaluate(() => window.__draftVoiceFixture.attempts[1]?.cancelled)).toBe(choice === 'discard');
    }
    expect(f.sends).toHaveLength(0);
  });
}

test('voice auto-send waits for keep when New chat confirmation is open at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
  await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
  await expect(page).toHaveURL(/#chat\/new$/);
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
  const guard = page.locator('[data-recued-chat-route-history-draft-guard]');
  await expect(guard).toBeFocused();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect.poll(() => page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(1);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:finished-during-confirmation'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
  await expect(guard).toBeVisible(); expect(f.sends).toHaveLength(0);
  await expect(page).toHaveURL(/#chat\/new$/);
  await guard.getByRole('button', { name: 'Keep writing', exact: true }).click();
  await expect(guard).toHaveCount(0);
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'draft-created', message: '',
    attachments: [{ file_id: 'file:finished-during-confirmation', media_class: 'voice' }] });
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
});

test('delete confirmation waits for a completed send to settle at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await input(page).fill('Check this first');
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="a"]');
  f.hold('chat.send');
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => f.sends.length).toBe(1);
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).not.toHaveAttribute('aria-busy', 'true');
  await expect(confirm).toHaveAttribute('title', 'Wait for Chat to finish answering before you delete this.');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled();
  await confirm.focus(); await expect(confirm).toBeFocused();
  // Preserve real pointer activation while bypassing Playwright's
  // aria-disabled check, so the execution guard is exercised too.
  await confirm.click({ force: true }); expect(f.deletes).toEqual([]);
  // Give the keyboard sequence its own focus target after the pointer action.
  await confirm.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Space');
  expect(f.deletes).toEqual([]); await expect(confirm).toBeFocused();
  f.sendAck.status = 'completed';
  f.release('chat.send');
  await expect(page.locator('[data-recued-chat-route-send]')).toHaveText('Send');
  await expect(confirm).not.toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).not.toHaveAttribute('title', 'Wait for Chat to finish answering before you delete this.');
  await expect(confirm).toBeFocused();
  f.hold('chat.session.delete'); await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…'); await expect(confirm).toBeFocused();
  await expect.poll(() => f.deletes).toEqual(['a']);
  f.release('chat.session.delete');
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  expect(f.deletes).toEqual(['a']); expect(f.sends).toHaveLength(1);
});

test('delete confirmation waits for every overlapping turn at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page);
  await input(page).fill('First request');
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="a"]');
  for (const message of ['First request', 'Second request']) await page.evaluate(message => window.__sendChatDraft(message), message);
  await expect(confirm).toHaveAttribute('aria-disabled', 'true'); await confirm.focus();
  const finish = (n: number) => page.evaluate(n => window.__publishChatDraftEvent({
    kind: 'chat.message_complete', session_id: 'a', turn_id: `turn-${n}`, cursor: n,
    final: { id: `answer-${n}`, session_id: 'a', turn_id: `turn-${n}`, role: 'assistant', contributor: 'model',
      content: `Answer ${n}`, target_server: 'self', ts: n + 2,
      picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: 'fixture', instance_id: 'drafts' } },
      model_used: { provider: 'local', model_id: 'fixture' } },
  }), n);
  await finish(1); await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Space'); expect(f.deletes).toEqual([]);
  await finish(2); await expect(confirm).not.toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toBeFocused(); await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  expect(f.sends).toHaveLength(2); expect(f.deletes).toEqual(['a']);
});

test('delete initiator waits for send admission and unlocks on failure at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await input(page).fill('Keep the failed request');
  f.hold('chat.send'); await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => f.sends.length).toBe(1);
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  const remove = page.locator('[data-recued-chat-route-session-delete="a"]');
  await expect(remove).toBeDisabled();
  f.fail.add('chat.send'); f.release('chat.send');
  await expect(remove).toBeEnabled();
  await expect(input(page)).toHaveValue('Keep the failed request');
  await remove.click(); await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  expect(f.deletes).toEqual(['a']); expect(f.sends).toHaveLength(1);
});

for (const width of [1280, 390]) {
  test(`blocks manual sends until current chat deletion is rejected at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const f = await setup(page);
    let text = 'Keep this reply';
    await input(page).fill(text);
    await page.locator('[data-chat-reply-action="question-a"]').click();
    await page.locator('[data-recued-chat-route-attach-input]').setInputFiles({
      name: 'Other.pdf', mimeType: 'application/pdf', buffer: Buffer.from('other'),
    });
    await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
    await openChatHistory(page);
    await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
    await page.locator('[data-recued-chat-route-session-delete="a"]').click();
    const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="a"]');
    f.hold('chat.session.delete'); await page.keyboard.press('Enter');
    await expect(confirm).toHaveText('Deleting…');
    await expect.poll(() => f.deletes).toEqual(['a']);
    await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:other'));
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
    const send = page.locator('[data-recued-chat-route-send]');
    await expect(send).toBeDisabled();
    await expect(send).toHaveAttribute('title', 'Waiting for this chat to finish deleting.');
    if (width === 1280) {
      text = 'Keep this edited reply';
      await input(page).fill(text);
      await expect(send).toBeDisabled();
      await send.evaluate(button => (button as HTMLButtonElement).click());
      await input(page).focus(); await page.keyboard.press('Control+Enter');
      await page.keyboard.press('Meta+Enter');
    }
    // The route's shared entry point must enforce the same lock even when
    // a caller bypasses the disabled button or the mobile history pane.
    await page.evaluate(text => window.__sendChatDraft(text), text);
    expect(f.sends).toHaveLength(0);
    await expect(input(page)).toHaveValue(text);
    await expect(page.locator('[data-chat-reply-draft="question-a"]')).toHaveCount(1);
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
    await expect(confirm).toHaveText('Deleting…');
    f.fail.add('chat.session.delete');
    f.release('chat.session.delete'); await expect(confirm).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('Recued could not delete this chat.');
    await f.open('a');
    await expect(input(page)).toHaveValue(text);
    await expect(page.locator('[data-chat-reply-draft="question-a"]')).toBeVisible();
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
    await expect(send).toBeEnabled();
    await expect(send).not.toHaveAttribute('title', 'Waiting for this chat to finish deleting.');
    expect(f.sends).toHaveLength(0);
    await send.click();
    await expect.poll(() => f.sends.length).toBe(1);
    expect(f.sends[0]).toMatchObject({ session_id: 'a', message: text, reply_to_message_id: 'question-a',
      attachments: [{ file_id: selected.file_id, selection_revision: selected.selection_revision },
        { file_id: 'file:other', media_class: 'document' }] });
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
    await expect(page.locator('[data-chat-reply-draft]')).toHaveCount(0);
    await expect(input(page)).toHaveValue('');
    expect(f.sends).toHaveLength(1); expect(f.deletes).toEqual(['a']);
  });
}

test('allows manual send while another chat deletion is pending at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await input(page).fill('Send to the current chat');
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="b"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="b"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="b"]');
  f.hold('chat.session.delete'); await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…');
  await expect(page.locator('[data-recued-chat-route-send]')).toBeEnabled();
  await input(page).focus(); await page.keyboard.press('Control+Enter');
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'a', message: 'Send to the current chat',
    attachments: [{ file_id: selected.file_id, selection_revision: selected.selection_revision }] });
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  await expect(input(page)).toHaveValue('');
  await expect(confirm).toHaveText('Deleting…');
  f.release('chat.session.delete'); await expect(confirm).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-session-row="b"]')).toHaveCount(0);
  await expect(page).toHaveURL(/#chat\/session\/a$/);
  expect(f.sends).toHaveLength(1); expect(f.deletes).toEqual(['b']);
});

test('voice auto-send waits for deletion Cancel at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
  await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="a"]');
  await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:cancelled-deletion-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
  await expect(confirm).toBeFocused(); expect(f.sends).toHaveLength(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'a', message: '',
    attachments: [{ file_id: 'file:cancelled-deletion-note', media_class: 'voice' }] });
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toBeFocused();
  expect(f.deletes).toEqual([]); expect(f.sends).toHaveLength(1);
});

for (const { outcome, completion } of [
  { outcome: 'deleted', completion: 'afterwards' },
  { outcome: 'rejected', completion: 'deleting' },
] as const) {
  test(`voice auto-send handles ${outcome === 'deleted' ? 'successful' : 'failed'} deletion (${completion}) at 1280px`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
    await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
    const mic = voiceControl(page);
    await mic.click();
    await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
    await openChatHistory(page);
    await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
    await page.locator('[data-recued-chat-route-session-delete="a"]').click();
    const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="a"]');
    const completeNote = async () => {
      await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
      await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
      await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:deletion-note'));
    };
    await expect(confirm).toBeFocused();
    f.hold('chat.session.delete'); await page.keyboard.press('Enter');
    await expect(confirm).toHaveText('Deleting…'); await expect(confirm).toBeFocused();
    await expect.poll(() => f.deletes).toEqual(['a']);
    if (completion === 'deleting') {
      await completeNote();
      await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
      await expect(confirm).toBeFocused();
    }
    await page.keyboard.press('Escape'); await expect(confirm).toHaveText('Deleting…');
    expect(f.sends).toHaveLength(0);
    if (outcome === 'rejected') f.fail.add('chat.session.delete');
    f.release('chat.session.delete'); await expect(confirm).toHaveCount(0);
    if (outcome === 'rejected') {
      await expect(page.getByRole('alert')).toContainText('Recued could not delete this chat.');
      await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(1);
      await expect(page).toHaveURL(/#chat\/session\/a$/);
      await expect.poll(() => f.sends.length).toBe(1);
      expect(f.sends[0]).toMatchObject({ session_id: 'a', message: '',
        attachments: [{ file_id: 'file:deletion-note', media_class: 'voice' }] });
    } else {
      await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
      await expect(page).toHaveURL(/#chat$/);
      expect(await page.evaluate(() => window.__draftVoiceFixture.attempts[0]?.cancelled)).toBe(true);
      await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
      expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(0);
      expect(f.sends).toHaveLength(0);
    }
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
    expect(f.deletes).toEqual(['a']);
  });
}

test('voice auto-send continues while another chat has deletion confirmation at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
  await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="b"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="b"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="b"]');
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:unrelated-deletion-note'));
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'a', message: '',
    attachments: [{ file_id: 'file:unrelated-deletion-note', media_class: 'voice' }] });
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Escape'); await expect(confirm).toHaveCount(0);
  expect(f.deletes).toEqual([]); expect(f.sends).toHaveLength(1);
});

test('deletion cancellation keeps voice with text for explicit Send at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
  await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
  await input(page).fill('Keep composing');
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:mixed-deletion-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-recued-chat-route-session-delete-confirm="a"]')).toHaveCount(0);
  await f.open('a');
  await input(page).fill('');
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
  expect(f.sends).toHaveLength(0); expect(f.deletes).toEqual([]);
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'a', message: '',
    attachments: [{ file_id: 'file:mixed-deletion-note', media_class: 'voice' }] });
});

test('keeps delete confirm focused through attached voice updates at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
  await input(page).fill('Keep this draft');
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
  const sessionId = 'a';
  await openChatHistory(page);
  await page.locator(`[data-recued-chat-route-session-actions="${sessionId}"] summary`).click();
  await page.locator(`[data-recued-chat-route-session-delete="${sessionId}"]`).click();
  const confirm = page.locator(`[data-recued-chat-route-session-delete-confirm="${sessionId}"]`);
  await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 3));
  await expect(confirm).toBeFocused();
  await page.evaluate(() => {
    window.__draftUploadFixture.finish(0, 'file:delete-guard-note');
  });
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  await expect(confirm).toBeFocused(); expect(f.deletes).toEqual([]);
  f.hold('chat.session.delete');
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…'); await expect(confirm).toBeFocused();
  await expect.poll(() => f.deletes).toEqual(['a']);
  f.release('chat.session.delete');
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-history-continue="b"]')).toBeFocused();
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  expect(f.deletes).toEqual(['a']);
  expect(f.sends).toHaveLength(0);
});

test('Escape cancels deletion from cancel for chat b at 1280px', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
  await input(page).fill('Keep this draft');
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="b"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="b"]').click();
  const confirm = page.locator('[data-recued-chat-route-session-delete-confirm="b"]');
  await expect(confirm).toBeFocused();
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await page.keyboard.press('Shift+Tab');
  if (browserName === 'webkit' && !await cancel.evaluate(button => button === document.activeElement)) {
    await confirm.focus(); await page.keyboard.press('Alt+Shift+Tab');
  }
  await expect(cancel).toBeFocused();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  const row = page.locator('[data-recued-chat-route-session-row="b"]');
  await expect(row).toBeFocused(); expect(f.deletes).toEqual([]);
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 3));
  await expect(row).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:escape-kept-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  await expect(row).toBeFocused();
  await expect(input(page)).toHaveValue('Keep this draft');
  await expect(page).toHaveURL(/#chat\/session\/a$/);
  expect(await page.evaluate(() => window.__draftVoiceFixture.attempts[0]?.cancelled)).toBe(false);
  expect(f.deletes).toEqual([]); expect(f.sends).toHaveLength(0);
});

test('keeps Deleting focused through voice updates before a rejected deletion at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
  await input(page).fill('Keep this draft');
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  const sessionId = 'a';
  await openChatHistory(page);
  const actions = page.locator(`[data-recued-chat-route-session-actions="${sessionId}"]`);
  const remove = actions.locator(`[data-recued-chat-route-session-delete="${sessionId}"]`);
  await actions.locator('summary').click(); await remove.click();
  const confirm = page.locator(`[data-recued-chat-route-session-delete-confirm="${sessionId}"]`);
  await expect(confirm).toBeFocused();
  f.hold('chat.session.delete'); await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Deleting…'); await expect(confirm).toBeFocused();
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
  await expect.poll(() => f.deletes).toEqual([sessionId]);
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveText('Deleting…'); await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 3));
  await expect(confirm).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:pending-delete-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).not.toHaveAttribute('disabled', '');
  await page.keyboard.press('Escape'); await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter'); await page.keyboard.press('Space');
  expect(f.deletes).toEqual([sessionId]);
  f.fail.add('chat.session.delete');
  f.release('chat.session.delete'); await expect(confirm).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Recued could not delete this chat.');
  await expect(actions).toHaveAttribute('open', ''); await expect(remove).toBeFocused();
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(1);
  await page.keyboard.press('Space'); await expect(confirm).toBeFocused();
  await expect(confirm).toHaveText('Delete permanently');
  await page.keyboard.press('Escape'); await expect(confirm).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toBeFocused();
  expect(f.deletes).toEqual([sessionId]);
  await expect(input(page)).toHaveValue('Keep this draft');
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  expect(f.sends).toHaveLength(0);
});

test('voice updates leave search focus alone while delete confirmation is open at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => { window.__draftVoiceFixture.allow(0); window.__draftVoiceFixture.holdStop(0); });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording'); await mic.click();
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="b"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="b"]').click();
  const search = page.locator('[data-recued-chat-route-history-search]');
  await search.fill('Conversation');
  await search.evaluate(element => (element as HTMLInputElement).setSelectionRange(1, 4));
  await page.evaluate(() => window.__draftVoiceFixture.finishStop(0));
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await expect(search).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 3)); await expect(search).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:search-focused-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  await expect(search).toBeFocused(); await expect(search).toHaveValue('Conversation');
  expect(await search.evaluate(element => {
    const field = element as HTMLInputElement; return [field.selectionStart, field.selectionEnd];
  })).toEqual([1, 4]);
  await expect(page.locator('[data-recued-chat-route-session-delete-confirm="b"]')).toBeVisible();
  expect(f.deletes).toEqual([]); expect(f.sends).toHaveLength(0);
});

test('deleting a parked chat cancels all its finishing notes and preserves the current recording at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page, 'direct', true);
  const mic = voiceControl(page);
  for (const n of [0, 1]) {
    await mic.click();
    await page.evaluate(n => { window.__draftVoiceFixture.allow(n); window.__draftVoiceFixture.holdStop(n); }, n);
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
    await mic.click();
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
  }
  await f.open('b'); await expect(page).toHaveURL(/#chat\/session\/b$/);
  await input(page).fill('Keep the current draft');
  await mic.click(); await page.evaluate(() => window.__draftVoiceFixture.allow(2));
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  await page.locator('[data-recued-chat-route-session-delete-confirm="a"]').click();
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__draftVoiceFixture.attempts.map(attempt => attempt.cancelled)))
    .toEqual([true, true, false]);
  await page.evaluate(() => {
    window.__draftVoiceFixture.finishStop(0); window.__draftVoiceFixture.failStop(1);
    window.__draftVoiceFixture.fail(0); window.__draftVoiceFixture.fail(1);
  });
  await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
  await expect(page.locator('[data-recued-chat-route-voice-error]')).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
  const backToChat = page.getByRole('button', { name: 'Back to chat', exact: true });
  if (await backToChat.isVisible()) await backToChat.click();
  await mic.click();
  await expect.poll(() => page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(1);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:current-note'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
  await expect(input(page)).toHaveValue('Keep the current draft');
  expect(f.sends).toHaveLength(0);
});

test('voice Stop label and send follow auto-send=false at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': false });
  await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
  const mic = voiceControl(page);
  await mic.focus(); await page.keyboard.press('Enter');
  await expect(mic).toHaveAccessibleName('Waiting for you to allow the microphone');
  await page.evaluate(() => window.__draftVoiceFixture.allow(0));
  await expect(mic).toHaveAccessibleName('Stop recording and attach');
  await expect(mic).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  expect(f.sends).toHaveLength(0);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:voice'));
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toContainText('Voice.webm');
  const send = page.locator('[data-recued-chat-route-send]');
  await expect(send).toBeEnabled();
  expect(f.sends).toHaveLength(0);
  await send.click();
  await expect.poll(() => f.sends.length).toBe(1);
  expect(f.sends[0]).toMatchObject({
    session_id: 'a', message: '', attachments: [{ file_id: 'file:voice', media_class: 'voice' }],
  });
});

test('voice Stop label follows edits with auto-send=true at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true, { 'ui.voice.auto_send': true });
  await page.getByRole('button', { name: 'Remove Quote.pdf', exact: true }).click();
  const mic = voiceControl(page);
  await mic.click();
  await page.evaluate(() => window.__draftVoiceFixture.allow(0));
  const emptyLabel = 'Stop recording and send';
  await expect(mic).toHaveAccessibleName(emptyLabel);
  const originalInput = (await input(page).elementHandle())!;
  const originalMic = (await mic.elementHandle())!;
  const expectDraft = async (text: string, caret: number) => {
    await expect(input(page)).toHaveValue(text);
    await expect(input(page)).toBeFocused();
    expect(await originalInput.evaluate(field => field.isConnected)).toBe(true);
    expect(await originalMic.evaluate(button => button.isConnected)).toBe(true);
    expect(await input(page).evaluate(element => {
      const field = element as HTMLTextAreaElement; return [field.selectionStart, field.selectionEnd];
    })).toEqual([caret, caret]);
  };
  await input(page).focus();
  await page.keyboard.type('draft');
  await expect(mic).toHaveAccessibleName('Stop recording and attach');
  await expectDraft('draft', 5);
  await input(page).evaluate(element => (element as HTMLTextAreaElement).setSelectionRange(1, 4));
  await page.keyboard.insertText('X');
  await expect(mic).toHaveAccessibleName('Stop recording and attach');
  await expectDraft('dXt', 2);
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Backspace');
  await expect(mic).toHaveAccessibleName(emptyLabel);
  await expectDraft('', 0);
  await page.keyboard.type('  ');
  await expect(mic).toHaveAccessibleName(emptyLabel);
  await expectDraft('  ', 2);
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Backspace');
  await expect(mic).toHaveAccessibleName(emptyLabel);
  await expectDraft('', 0);
  await mic.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  expect(f.sends).toHaveLength(0);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:edited-voice'));
  await expect.poll(() => f.sends.length).toBe(1);
});

test('clears voice feedback only when a conversation switch succeeds at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page, 'direct', true);
  const error = page.locator('[data-recued-chat-route-voice-error]');
  await input(page).fill('Keep the original draft');
  await voiceControl(page).click();
  await page.evaluate(() => window.__draftVoiceFixture.refuse(0));
  await expect(error).toContainText('permission was refused');
  f.fail.add('open:b');
  await f.open('b');
  await expect(page.getByText('The fixture connection was interrupted.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#chat\/session\/a$/);
  await expect(input(page)).toHaveValue('Keep the original draft');
  await expect(error).toContainText('permission was refused');

  await f.open('b'); await expect(page).toHaveURL(/#chat\/session\/b$/);
  await expect(error).toHaveCount(0);
  await f.open('a'); await expect(page).toHaveURL(/#chat\/session\/a$/);
  await expect(input(page)).toHaveValue('Keep the original draft');
  await expect(error).toHaveCount(0);
  await voiceControl(page).click();
  await page.evaluate(() => window.__draftVoiceFixture.allow(1));
  await expect(voiceControl(page)).toHaveAttribute('data-recued-chat-route-voice', 'recording');
  await page.evaluate(() => window.__draftVoiceFixture.fail(1));
  await expect(error).toContainText('Try recording again');
  await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
  await expect(page).toHaveURL(/#chat\/new$/);
  await expect(error).toHaveCount(0);
  await voiceControl(page).click();
  await page.evaluate(() => window.__draftVoiceFixture.refuse(2));
  await expect(error).toContainText('permission was refused');
  await f.open('a'); await expect(page).toHaveURL(/#chat\/session\/a$/);
  await expect(input(page)).toHaveValue('Keep the original draft');
  await expect(error).toHaveCount(0);
  expect(f.sends).toHaveLength(0);
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(0);
});

test('interrupted uploads survive repair and explicit file picking stays with its chat at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page);
  const filename = 'Customer proposal needing a fresh file selection.pdf';
  await input(page).fill('Keep this file with a');
  await page.locator('[data-recued-chat-route-attach-input]').setInputFiles({
    name: filename, mimeType: 'application/pdf', buffer: Buffer.from('fixture bytes'),
  });
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await f.open('b'); await expect(input(page)).toHaveValue(''); await input(page).fill('Keep b');
  await page.evaluate(() => window.__repairChatDrafts());
  await page.evaluate(() => window.__repairChatDrafts());
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts)).toEqual([
    expect.objectContaining({ filename, destroyed: true }),
  ]);
  await f.open('a'); await expect(input(page)).toHaveValue('Keep this file with a');
  const chip = page.locator('[data-recued-chat-route-attachment="needs-file"]');
  await expect(chip).toContainText(filename);
  await expect(chip).toContainText('Upload interrupted.');
  const send = page.locator('[data-recued-chat-route-send]');
  await expect(send).toBeDisabled();
  expect(f.sends).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The chat cuts off what sticks out of it, so the page's width never shows a file that does not fit.
  expect(await page.locator('[data-recued-chat-route-thread]').evaluate(chat => chat.scrollWidth <= chat.clientWidth)).toBe(true);

  // Cancelling the native picker keeps the reminder. Keyboard activation
  // then picks a file after navigating away; it must replace a's own row.
  const retry = page.getByRole('button', { name: `Choose ${filename} again`, exact: true });
  let chooserEvent = page.waitForEvent('filechooser');
  await retry.click(); await (await chooserEvent).setFiles([]);
  await expect(chip).toHaveCount(1); await expect(send).toBeDisabled();
  chooserEvent = page.waitForEvent('filechooser');
  await retry.focus(); await page.keyboard.press('Enter');
  const chooser = await chooserEvent;
  await f.open('b'); await expect(input(page)).toHaveValue('Keep b');
  await chooser.setFiles({ name: filename, mimeType: 'application/pdf', buffer: Buffer.from('chosen bytes') });
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(2);
  await expect(page.locator('[data-recued-chat-route-attachments]')).toHaveCount(0);
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:retired'));
  await f.open('a'); await expect(input(page)).toHaveValue('Keep this file with a');
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  await expect(send).toBeDisabled();
  await page.evaluate(() => window.__draftUploadFixture.finish(1, 'file:chosen'));
  await expect(page.locator('[data-recued-chat-route-attachment="needs-file"]')).toHaveCount(0);
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(2);
  await expect(send).toBeEnabled(); expect(f.sends).toHaveLength(0);
  await send.click();
  await expect(input(page)).toHaveValue('');
  expect(f.sends).toHaveLength(1);
  expect(f.sends[0]).toMatchObject({ session_id: 'a', attachments: [
    { file_id: selected.file_id, selection_revision: selected.selection_revision }, { file_id: 'file:chosen' },
  ] });
  await f.open('b'); await expect(input(page)).toHaveValue('Keep b');
});

const openNativePicker = async (page: Page, menu = false) => {
  const pending = page.waitForEvent('filechooser');
  const attach = page.getByRole('button', { name: 'Attach a file', exact: true });
  if (menu) {
    await attach.click();
    const upload = page.getByRole('button', { name: 'Upload files', exact: true });
    await upload.focus(); await page.keyboard.press('Enter');
  } else {
    await attach.focus(); await page.keyboard.press('Enter');
  }
  return pending;
};

test('normal file selection stays with its originating chat and preserves current focus at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await setup(page, 'menu');
  await input(page).fill('Keep a');
  await (await openNativePicker(page, true)).setFiles([]);
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(0);
  const chooser = await openNativePicker(page, true);
  await f.open('b'); await expect(input(page)).toHaveValue(''); await input(page).fill('Keep b');
  await chooser.setFiles([
    { name: 'First.pdf', mimeType: 'application/pdf', buffer: Buffer.from('first fixture') },
    { name: 'Second.pdf', mimeType: 'application/pdf', buffer: Buffer.from('second fixture') },
  ]);
  await expect(input(page)).toHaveValue('Keep b'); await expect(input(page)).toBeFocused();
  await expect(page.locator('[data-recued-chat-route-attachments]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts.map(attempt => attempt.filename)))
    .toEqual(['First.pdf', 'Second.pdf']);
  await openChatHistory(page);
  await expect(page.locator('[data-recued-chat-route-session-row="a"] [data-chat-session-draft]')).toBeVisible();
  await page.evaluate(() => {
    window.__draftUploadFixture.finish(0, 'file:first'); window.__draftUploadFixture.finish(1, 'file:second');
  });
  await f.open('a'); await expect(input(page)).toHaveValue('Keep a');
  await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(3);
  await expect(page.getByText('First.pdf', { exact: true })).toBeVisible();
  await expect(page.getByText('Second.pdf', { exact: true })).toBeVisible();
  await f.open('b'); await expect(input(page)).toHaveValue('Keep b');
  expect(f.sends).toHaveLength(0);
});

test('deleting the parked source conversation invalidates its outstanding native picker', async ({ page }) => {
  const f = await setup(page);
  const chooser = await openNativePicker(page);
  await f.open('b'); await expect(input(page)).toHaveValue('');
  await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-actions="a"] summary').click();
  await page.locator('[data-recued-chat-route-session-delete="a"]').click();
  await page.locator('[data-recued-chat-route-session-delete-confirm="a"]').click();
  await expect(page.locator('[data-recued-chat-route-session-row="a"]')).toHaveCount(0);
  await chooser.setFiles({ name: 'Deleted-chat.pdf', mimeType: 'application/pdf', buffer: Buffer.from('deleted chat') });
  expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(0);
  await expect(page.locator('[data-recued-chat-route-attachments]')).toHaveCount(0);
  expect(f.sends).toHaveLength(0);
});

test('keeps attachment controls focused through progress and refresh at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await page.locator('[data-recued-chat-route-attach-input]').setInputFiles([
    { name: 'Shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('first') },
    { name: 'Shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('second') },
  ]);
  const attach = page.getByRole('button', { name: 'Attach a file', exact: true });
  await attach.focus();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 1));
  await expect(attach).toBeFocused();
  const preview = page.getByRole('button', { name: 'Preview Quote.pdf', exact: true });
  await preview.focus();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 2));
  await expect(preview).toBeFocused();
  const secondRemove = page.getByRole('button', { name: 'Remove Shared.pdf', exact: true }).nth(1);
  const secondId = await secondRemove.getAttribute('data-recued-chat-route-attachment-remove');
  await secondRemove.focus();
  await page.evaluate(() => window.__draftUploadFixture.fail(1));
  await expect(page.locator(`[data-recued-chat-route-attachment-remove="${secondId}"]`)).toBeFocused();
  const retry = page.getByRole('button', { name: 'Choose Shared.pdf again', exact: true });
  await retry.focus();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 3));
  await expect(retry).toBeFocused();
  await page.evaluate(() => window.__refreshChatDrafts());
  await expect(retry).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:first'));
  await expect(retry).toBeFocused();
  const chooserEvent = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooserEvent).setFiles({ name: 'Shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('retry') });
  await expect(input(page)).toBeFocused();
  await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
  expect(f.sends).toHaveLength(0);
});

test('keeps the attach menu and its keyboard target through redraws at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await setup(page, 'menu');
  await page.locator('[data-recued-chat-route-attach-input]').setInputFiles({ name: 'Progress.pdf', mimeType: 'application/pdf', buffer: Buffer.from('progress') });
  const attach = page.getByRole('button', { name: 'Attach a file', exact: true });
  await attach.click();
  const choose = page.getByRole('button', { name: 'Choose from Files', exact: true });
  await expect(choose).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 1));
  await expect(choose).toBeFocused(); await expect(attach).toHaveAttribute('aria-expanded', 'true');
  const upload = page.getByRole('button', { name: 'Upload files', exact: true });
  await upload.focus();
  await page.evaluate(() => window.__refreshChatDrafts());
  await expect(upload).toBeFocused(); await expect(attach).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(attach).toBeFocused(); await expect(attach).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 2));
  await expect(attach).toBeFocused(); await expect(upload).toBeHidden();
});

test('removing attachments moves focus by stable row order at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await page.locator('[data-recued-chat-route-attach-input]').setInputFiles([
    { name: 'Shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('first') },
    { name: 'Shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('second') },
    { name: 'Last.pdf', mimeType: 'application/pdf', buffer: Buffer.from('last') },
  ]);
  await page.getByRole('button', { name: 'Remove Shared.pdf', exact: true }).nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove Last.pdf', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove Shared.pdf', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove Quote.pdf', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Attach a file', exact: true })).toBeFocused();
  await expect(page.locator('[data-recued-chat-route-attachments]')).toHaveCount(0);
  expect(f.sends).toHaveLength(0);
});

test('preview return focus survives redraws without escaping the modal or a repair at 1280px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const f = await setup(page);
  await page.locator('[data-recued-chat-route-attach-input]').setInputFiles({ name: 'Progress.pdf', mimeType: 'application/pdf', buffer: Buffer.from('progress') });
  const preview = page.getByRole('button', { name: 'Preview Quote.pdf', exact: true });
  await preview.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'File preview', exact: true });
  const close = dialog.getByRole('button', { name: 'Close preview', exact: true });
  await expect(close).toBeFocused();
  await page.evaluate(() => window.__draftUploadFixture.progress(0, 2));
  await expect(close).toBeFocused();
  await page.evaluate(() => window.__refreshChatDrafts());
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(preview).toBeFocused();
  await page.keyboard.press('Enter'); await expect(dialog).toBeVisible();
  await page.evaluate(() => window.__repairChatDrafts());
  await expect(dialog).toHaveCount(0); await expect(input(page)).toBeFocused();
  expect(f.sends).toHaveLength(0);
});

test.describe('voice capture in the full-app leave guards', () => {
  let shellBundle: string;
  const pageErrors: Error[] = [];
  test.beforeAll(async () => {
    const result = await build({
      entryPoints: [resolve(root, 'apps/webclient/e2e/harness/full-app-harness.ts')],
      plugins: [uploadFixturePlugin],
      bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
      resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'],
      tsconfig: resolve(root, 'apps/webclient/tsconfig.json'), logLevel: 'silent',
    });
    shellBundle = result.outputFiles[0]!.text;
  });
  test.beforeEach(({ page }) => {
    pageErrors.length = 0;
    page.on('pageerror', error => pageErrors.push(error));
  });
  test.afterEach(() => expect(pageErrors, 'uncaught full-app errors').toEqual([]));

  // The real shell, route and browser capture adapter use fixture-owned device
  // primitives. No native microphone permission, hardware or provider is used.
  const bootShell = async (page: Page) => {
    await page.addInitScript(() => {
      type Attempt = { granted: boolean; started: boolean; stopped: boolean };
      const attempts: Attempt[] = [];
      const controls: Array<{ allow(): void; refuse(): void }> = [];
      const recorders = new Map<Attempt, Recorder>();
      class Track extends EventTarget {
        readyState = 'live';
        attempt: Attempt;
        constructor(attempt: Attempt) { super(); this.attempt = attempt; }
        stop() { this.readyState = 'ended'; this.attempt.stopped = true; }
      }
      class Recorder {
        static isTypeSupported() { return true; }
        attempt: Attempt;
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        holdStop = false;
        constructor(stream: { attempt: Attempt }) {
          this.attempt = stream.attempt; recorders.set(this.attempt, this);
        }
        start() { this.attempt.started = true; }
        finish(empty = false) {
          this.ondataavailable?.({ data: new Blob(empty ? [] : ['voice']) }); this.onstop?.();
        }
        stop() { if (!this.holdStop) this.finish(); }
      }
      Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: Recorder });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: () => new Promise((resolve, reject) => {
          const attempt = { granted: false, started: false, stopped: false }; attempts.push(attempt);
          controls.push({
            allow: () => { attempt.granted = true; resolve({ attempt, getTracks: () => [new Track(attempt)] }); },
            refuse: () => reject(Object.assign(new Error('Microphone refused'), { name: 'NotAllowedError' })),
          });
        }),
      } });
      window.__voiceLeaveFixture = { attempts,
        allow: n => controls[n]!.allow(), refuse: n => controls[n]!.refuse(),
        holdStop: n => { recorders.get(attempts[n]!)!.holdStop = true; },
        finishStop: (n, empty) => recorders.get(attempts[n]!)!.finish(empty),
        failStop: n => recorders.get(attempts[n]!)!.onerror?.() };
    });
    await page.route('**/full-app-harness.js', route => route.fulfill({ contentType: 'text/javascript', body: shellBundle }));
    await page.route('**/tokens.css', route => route.fulfill({ contentType: 'text/css', body: tokens }));
    await page.goto(`${origin}/full-app-harness.html?chat=session&ai_transcription=configured#chat/session/chat_1`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(voiceControl(page)).toHaveAttribute('data-recued-chat-route-voice', 'idle');
  };
  const unloadIsAllowed = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  const leaveChat = async (page: Page, accept: boolean) => {
    const dialogReady = page.waitForEvent('dialog', { timeout: 5000 });
    const navigation = page.evaluate(() => window.__app.setHash('#reception'));
    const dialog = await dialogReady;
    const message = dialog.message();
    if (accept) await dialog.accept(); else await dialog.dismiss();
    await navigation;
    return message;
  };

  test('releases every discarded draft recorder while preserving parked audio at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootShell(page);
    const mic = voiceControl(page);
    await mic.click(); await page.evaluate(() => window.__voiceLeaveFixture.allow(0));
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
    await page.evaluate(() => window.__voiceLeaveFixture.holdStop(0)); await mic.click();
    await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
    await expect(input(page)).toHaveValue('');
    for (const n of [1, 2]) {
      await mic.click(); await page.evaluate(n => window.__voiceLeaveFixture.allow(n), n);
      await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
      await page.evaluate(n => window.__voiceLeaveFixture.holdStop(n), n); await mic.click();
    }
    await openChatHistory(page); await page.locator('[data-recued-chat-route-new-session]').click();
    await expect(page.locator('[data-recued-chat-route-history-draft-guard]')).toBeVisible();
    await page.getByRole('button', { name: 'Throw it away and start a new one', exact: true }).click();
    expect(await page.evaluate(() => window.__voiceLeaveFixture.attempts.map(attempt => attempt.stopped)))
      .toEqual([false, true, true]);
    await page.evaluate(() => { window.__voiceLeaveFixture.finishStop(1); window.__voiceLeaveFixture.failStop(2); });
    await expect(page.locator('[data-recued-chat-route-voice-error]')).toHaveCount(0);
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(0);
    await page.evaluate(() => window.__voiceLeaveFixture.finishStop(0));
    await expect.poll(() => page.evaluate(() => window.__draftUploadFixture.attempts.length)).toBe(1);
    expect(await page.evaluate(() => window.__voiceLeaveFixture.attempts[0]?.stopped)).toBe(true);
    expect(await unloadIsAllowed(page)).toBe(false);
    await openChatHistory(page); await page.locator('[data-recued-chat-route-session-row="chat_1"]').click();
    await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
    await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:parked-note'));
    await expect(page.locator('[data-recued-chat-route-attachment="attached"]')).toHaveCount(1);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  });

  test('protects a stopped recording until audio settles at 1280px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await bootShell(page);
    const mic = voiceControl(page);
    await mic.click(); await page.evaluate(() => window.__voiceLeaveFixture.allow(0));
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'recording');
    await page.evaluate(() => window.__voiceLeaveFixture.holdStop(0));
    await mic.click();
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'idle');
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
    expect(await unloadIsAllowed(page)).toBe(false);
    expect(await leaveChat(page, false)).toBe('Discard unfinished voice notes and leave Chat?');
    expect(await page.evaluate(() => window.__voiceLeaveFixture.attempts[0]?.stopped)).toBe(false);
    await expect(page).toHaveURL(/#chat\/session\/chat_1$/);

    await page.evaluate(() => window.__voiceLeaveFixture.finishStop(0, false));
    await expect.poll(() => page.evaluate(() => window.__voiceLeaveFixture.attempts[0]?.stopped)).toBe(true);
    await expect(page.locator('[data-recued-chat-route-attachment="uploading"]')).toHaveCount(1);
    expect(await unloadIsAllowed(page)).toBe(false);
    expect(await leaveChat(page, false)).toBe('Discard unsaved changes?');
    await page.evaluate(() => window.__draftUploadFixture.finish(0, 'file:finished-note'));
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(1);
    await expect(page.locator('[data-recued-chat-route-attachment]')).toHaveCount(0);
    await expect.poll(() => unloadIsAllowed(page)).toBe(true);
  });

  test('guards opening capture on reload and cross-route leave at 1280px', async ({ page }) => {
    const prompt = 'Cancel this microphone request and leave Chat?';
    await page.setViewportSize({ width: 1280, height: 844 });
    await bootShell(page);
    expect(await unloadIsAllowed(page)).toBe(true);
    const mic = voiceControl(page);
    await mic.focus(); await page.keyboard.press('Enter');
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'opening');
    expect(await unloadIsAllowed(page)).toBe(false);
    expect(await leaveChat(page, false)).toBe(prompt);
    await expect(page).toHaveURL(/#chat\/session\/chat_1$/);
    expect(await page.evaluate(() => window.__app.activeRoute())).toBe('chat');
    await expect(mic).toHaveAttribute('data-recued-chat-route-voice', 'opening');
    expect(await page.evaluate(() => window.__voiceLeaveFixture.attempts[0]?.stopped)).toBe(false);
    expect(await unloadIsAllowed(page)).toBe(false);
    expect(await leaveChat(page, true)).toBe(prompt);
    expect(await page.evaluate(() => window.__app.activeRoute())).toBe('reception');
    await expect(mic).toHaveCount(0);
    await page.evaluate(() => window.__voiceLeaveFixture.allow(0));
    await expect.poll(() => page.evaluate(() => window.__voiceLeaveFixture.attempts[0]?.stopped)).toBe(true);
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
    expect(await unloadIsAllowed(page)).toBe(true);
  });
});
