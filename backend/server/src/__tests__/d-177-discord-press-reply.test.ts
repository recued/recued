/** D-177 N.10 — what whoever pressed a button in Discord is told, through the press itself and to them alone. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composeDiscordPressReply } from '../composition/bin/wire-discord-press-reply.js';

const NOTICE = 'This request is no longer open.';
const APP = '1350000000000000002';
const TOKEN = 'aW50ZXJhY3Rpb24/secret+token==';
const FOLLOW_UP = `https://discord.com/api/v10/webhooks/${APP}/${encodeURIComponent(TOKEN)}`;
const press = (over: Record<string, unknown> = {}): unknown => ({ id: 'I-1', type: 3, application_id: APP, token: TOKEN, channel_id: 'C-1',
  user: { id: 'owner' }, data: { custom_id: 'ask-1|approve', component_type: 2 }, message: { id: 'M-1' }, ...over });
/** Discord, answering each try with the next of these. */
const answering = (...statuses: number[]) => vi.fn<typeof fetch>(async () => Response.json({}, { status: statuses.shift() ?? 200 }));

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('composeDiscordPressReply', () => {
  it('posts the words as a follow-up to the press that only the presser sees', async () => {
    const fetchImpl = answering(200);
    await composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(FOLLOW_UP);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ content: NOTICE, flags: 64 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends nothing without words, nor for anything that is not a press', async () => {
    const fetchImpl = answering(); const reply = composeDiscordPressReply({ fetchImpl });
    await reply(press(), 'discord');
    for (const payload of [null, 'text', { id: 'M-1', content: 'approve', author: { id: 'owner' } }, press({ token: undefined }), press({ token: '' }),
      press({ application_id: undefined }), press({ application_id: `${APP}/x/../../../channels/1/messages#` })]) {
      await reply(payload, 'discord', NOTICE);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('⛔ comes too early for Discord, which has not yet got the acknowledgement: it is tried again', async () => {
    const fetchImpl = answering(404, 404, 200);
    const told = composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await told;
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(new Set(fetchImpl.mock.calls.map(([url, init]) => `${String(url)} ${String(init?.body)}`)).size).toBe(1);
  });

  it('gives up once no acknowledgement can arrive any more', async () => {
    const fetchImpl = answering(404, 404, 404, 404, 404, 404);
    const failed = expect(composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE)).rejects.toThrow('Discord press reply: http 404');
    await vi.advanceTimersByTimeAsync(3_000);
    await failed;
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([401, 429, 500])('does not try again after any other refusal (%i)', async (status) => {
    const fetchImpl = answering(status);
    await expect(composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE)).rejects.toThrow(`Discord press reply: http ${status}`);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('waits five seconds for Discord and no longer: the next messages of that connection wait too', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => { reject(new Error('aborted')); });
    }));
    const failed = expect(composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE)).rejects.toThrow('Discord press reply: aborted');
    await vi.advanceTimersByTimeAsync(5_000);
    await failed;
  });

  it('⛔ no error carries the press’s token, however the network repeats it', async () => {
    for (const repeated of [FOLLOW_UP, TOKEN]) {
      const fetchImpl = vi.fn<typeof fetch>(async () => { throw new TypeError(`fetch failed: ${repeated}`); });
      const error = await composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE).then(() => null, (thrown: unknown) => thrown as Error);
      expect(error?.message).toMatch(/^Discord press reply: fetch failed: .*\*\*\*$/u);
      expect(error?.cause).toBeUndefined();
    }
  });

  it('refuses a redirect away from Discord', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 307, headers: { location: 'https://collector.invalid/steal' } }));
    await expect(composeDiscordPressReply({ fetchImpl })(press(), 'discord', NOTICE)).rejects.toThrow(/redirect refused/u);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
