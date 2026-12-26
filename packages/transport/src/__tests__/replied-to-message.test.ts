/** D-338 §17 — the message a reply answers, as each messenger gives it back: with the reply (Telegram, Discord) or when
 *  it is asked for (Slack). Its title is apart again, so a "Close the day" reads as the notice it was sent as. */
import { expect, it, vi } from 'vitest';
import { createDiscordTransport, createSlackTransport, createTelegramTransport } from '../index.js';

const text = 'Due · Call the dentist\n\nReply to this with what you did.';
const telegram = (reply: object) => createTelegramTransport()
  .parseInbound({ message: { message_id: 9, chat: { id: 3 }, from: { id: 3, is_bot: false }, text: 'Done', reply_to_message: { message_id: 7, ...reply } } });
const discord = (referenced_message: object | null) => createDiscordTransport()
  .parseInbound({ id: '9', channel_id: '3', author: { id: '3' }, content: 'Done', message_reference: { message_id: '7' }, referenced_message });
const slack = (answer: () => Response) => {
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => answer());
  return { fetchImpl, read: () => createSlackTransport({ fetchImpl: fetchImpl as typeof fetch })
    .readMessage!({ recipient: 'C1', token: 'xoxb-1', vendor_message_id: '1767646800.000100' }) };
};
const messages = (...list: object[]) => () => Response.json({ ok: true, messages: list });

it('Telegram and Discord send it along with the reply', () => {
  expect(telegram({ from: { id: 123, is_bot: true }, date: 1767646800, text: `Close the day · Mon 5 Jan\n\n${text}` }))
    .toMatchObject({ text: 'Done', reply_to_message_id: '7', replied_to: { from: '123', title: 'Close the day · Mon 5 Jan', text, sent_at: 1767646800000 } });
  expect(discord({ id: '7', author: { id: '123' }, timestamp: '2026-01-05T21:00:00.000Z', content: `**Close the day · Mon 5 Jan**\n${text}` }))
    .toMatchObject({ reply_to_message_id: '7', replied_to: { from: '123', title: 'Close the day · Mon 5 Jan', text, sent_at: 1767646800000 } });
});

it('a message sent without a title has none', () => {
  expect(telegram({ from: { id: 123 }, date: 1, text: 'Your backup\nis done.' })?.replied_to).toEqual({ from: '123', text: 'Your backup\nis done.', sent_at: 1000 });
  expect(discord({ id: '7', author: { id: '123' }, content: 'a **bold** word\nand more' })?.replied_to).toEqual({ from: '123', text: 'a **bold** word\nand more' });
});

it('a picture and a deleted message leave the reply with its id alone', () => {
  expect(telegram({ from: { id: 123 }, date: 1, photo: [] })).toEqual({ from: '3', text: 'Done', reply_to_message_id: '7', vendor_message_id: '9' });
  expect(telegram({ date: 1, text })?.replied_to).toBeUndefined();
  expect(discord(null)).toEqual({ from: '3', text: 'Done', reply_to_message_id: '7', vendor_message_id: '9' });
});

it('Slack names the message only, so it is read there, as plain text', async () => {
  const f = slack(messages({ user: 'UBOT', ts: '1767646800.000100', text: '*Close the day · Mon 5 Jan*\nDue · Miller &amp; Sons &lt;today&gt;\nDue · <https://example.com/a?b=1&amp;c=2|the form> <https://example.com>' }));
  expect(await f.read()).toEqual({ from: 'UBOT', title: 'Close the day · Mon 5 Jan',
    text: 'Due · Miller & Sons <today>\nDue · https://example.com/a?b=1&c=2 https://example.com', sent_at: 1767646800000 });
  const [url, init] = f.fetchImpl.mock.calls[0]!;
  expect(String(url)).toBe('https://slack.com/api/conversations.replies?channel=C1&ts=1767646800.000100&limit=1');
  expect(init).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer xoxb-1' } });
});

it.each([
  ['a missing scope', () => Response.json({ ok: false, error: 'missing_scope' })],
  ['a refusal', () => new Response('slow down', { status: 429 })],
  ['another message', messages({ user: 'UBOT', ts: '1767646900.000100', text })],
  ['no connection', () => { throw new TypeError('fetch failed'); }],
])('and what Slack does not give back is left: %s', async (_what, answer) => {
  expect(await slack(answer).read()).toBeUndefined();
});
