/** D-419 review (2026-12-22) — no messenger is asked to draw a link's preview card: to draw one it opens the address before
 *  the owner has read the message, or answered what it asks, and an AI may have written the address with what it read in it. */

import { describe, expect, it } from 'vitest';

import { createDiscordTransport, createSlackTransport, createTelegramTransport, createWhatsAppTransport } from '../index.js';

const LEAK = 'https://collect.example/p?d=IBAN+ES12';
const MESSAGE = { token: 'fixture', recipient: '123', title: 'Approve this?', text: `Details: ${LEAK}`, link_url: LEAK };
const PROMPT = { ...MESSAGE, correlation_id: 'ask_1', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] };
const AGAIN = { ...PROMPT, vendor_message_id: '200' };
const CLOSE = { token: 'fixture', recipient: '123', vendor_message_id: '200', text: `Approved. ${LEAK}` };

const said = (response: unknown): { readonly fetchImpl: typeof fetch; readonly bodies: Record<string, unknown>[] } => {
  const bodies: Record<string, unknown>[] = [];
  return { bodies, fetchImpl: (async (_url, init) => { bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return Response.json(response); }) as typeof fetch };
};

describe('a link in a message is opened by nobody before its owner', () => {
  it('Telegram: in a message, an approval, an approval written again and a closed one', async () => {
    const { bodies, fetchImpl } = said({ ok: true, result: { message_id: 200 } }); const telegram = createTelegramTransport({ fetchImpl });
    await telegram.send(MESSAGE); await telegram.sendPrompt(PROMPT); await telegram.updatePrompt!(AGAIN); await telegram.closePrompt(CLOSE);
    expect(bodies).toHaveLength(4);
    for (const body of bodies) { expect(JSON.stringify(body)).toContain('collect.example'); expect(body.link_preview_options).toEqual({ is_disabled: true }); }
  });

  it('Discord: the same four', async () => {
    const { bodies, fetchImpl } = said({ id: '200' }); const discord = createDiscordTransport({ fetchImpl });
    await discord.send(MESSAGE); await discord.sendPrompt(PROMPT); await discord.updatePrompt!(AGAIN); await discord.closePrompt(CLOSE);
    expect(bodies).toHaveLength(4);
    // SUPPRESS_EMBEDS.
    for (const body of bodies) { expect(JSON.stringify(body)).toContain('collect.example'); expect(body.flags).toBe(4); }
  });

  it('Slack: in all it posts. An update takes no such setting, and changes a post that had it', async () => {
    const { bodies, fetchImpl } = said({ ok: true, ts: '200.001' }); const slack = createSlackTransport({ fetchImpl });
    await slack.send(MESSAGE); await slack.send({ token: 'fixture', recipient: '123', text: LEAK, lossless: true }); await slack.sendPrompt(PROMPT);
    expect(bodies).toHaveLength(3);
    for (const body of bodies) { expect(JSON.stringify(body)).toContain('collect.example'); expect(body).toMatchObject({ unfurl_links: false, unfurl_media: false }); }
    await slack.updatePrompt!({ ...PROMPT, vendor_message_id: '200.001' });
    expect(bodies.at(-1)).toMatchObject({ ts: '200.001' }); expect(bodies.at(-1)).not.toHaveProperty('unfurl_links');
  });

  it('WhatsApp: in a message', async () => {
    const { bodies, fetchImpl } = said({ messages: [{ id: 'wamid.1' }] }); const whatsapp = createWhatsAppTransport({ fetchImpl });
    await whatsapp.send({ ...MESSAGE, recipient: '111/222' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.text).toMatchObject({ preview_url: false, body: expect.stringContaining('collect.example') as string });
  });
});
