/** D-342 §69 (2026-12-12) — Telegram's "typing…" (`sendChatAction`), which the messenger turn shows while
 *  it works on its answer (`backend/server/src/composition/bin/messenger-typing.ts`). */
import { describe, expect, it } from 'vitest';
import { createSlackTransport, createTelegramTransport } from '@recued/transport';

const recording = (json: unknown, status = 200): { fetchImpl: typeof fetch; calls: Array<{ url: string; body: unknown }> } => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? 'null')) });
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
};

describe('D-342 §69 — Telegram shows the bot typing', () => {
  it('posts sendChatAction "typing" to the chat', async () => {
    const { fetchImpl, calls } = recording({ ok: true, result: true });
    const transport = createTelegramTransport({ fetchImpl });
    await expect(transport.sendTyping!({ recipient: '99', token: '12345:telegram-secret' })).resolves.toEqual({ ok: true });
    expect(calls).toEqual([{ url: 'https://api.telegram.org/bot12345:telegram-secret/sendChatAction',
      body: { chat_id: '99', action: 'typing' } }]);
  });

  it("names a forum chat's topic, and refuses one that is not a number without calling", async () => {
    const { fetchImpl, calls } = recording({ ok: true, result: true });
    const transport = createTelegramTransport({ fetchImpl });
    await transport.sendTyping!({ recipient: '-100123', token: 't:k', thread_id: '42' });
    expect(calls[0]?.body).toEqual({ chat_id: '-100123', action: 'typing', message_thread_id: 42 });
    const refused = await transport.sendTyping!({ recipient: '-100123', token: 't:k', thread_id: 'topic' });
    expect(refused.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("says Telegram's refusal as a result, never a throw", async () => {
    const { fetchImpl } = recording({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 403);
    const result = await createTelegramTransport({ fetchImpl }).sendTyping!({ recipient: '99', token: 't:k' });
    expect(result.ok).toBe(false);
  });

  it('is Telegram\'s alone: Slack\'s bot has no way to show it', () => {
    expect(createSlackTransport({}).sendTyping).toBeUndefined();
  });
});
