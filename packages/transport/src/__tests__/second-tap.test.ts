/** 2026-12-26 — a chat app sends one tap as it is made, so an answer whose wrong tap would last is asked about first: by
 *  the app itself where it can (Slack), else by two buttons put in place of the answers. Here each vendor's own shape of
 *  both, and that every button comes back as what it was. */
import { describe, expect, it } from 'vitest';
import { createDiscordTransport, createSlackTransport, createTelegramTransport, createWhatsAppTransport, encodeWhatsAppAddress,
  type InteractiveTransport, type OutboundPrompt, type OutboundPromptOption, type TransportSendResult } from '@recued/transport';
import { decodeChoice, encodeChoice } from '../callback.js';

interface Button { readonly label: string; readonly payload: string; readonly red: boolean; readonly native?: unknown }
interface App {
  readonly recipient: string;
  readonly make: (fetchImpl: typeof fetch) => InteractiveTransport;
  /** The buttons of what was sent, read from the vendor's own request. */
  readonly buttons: (body: any) => Button[];
  /** That button pressed, as the vendor reports it. */
  readonly press: (payload: string) => unknown;
}
const apps: Record<'slack' | 'telegram' | 'discord' | 'whatsapp', App> = {
  slack: {
    recipient: 'D1', make: (fetchImpl) => createSlackTransport({ fetchImpl }),
    buttons: (body) => body.blocks.at(-1).elements.map((one: any) => ({
      label: one.text.text, payload: one.value, red: one.style === 'danger', ...(one.confirm ? { native: one.confirm } : {}) })),
    press: (value) => ({ type: 'block_actions', user: { id: 'U1' }, actions: [{ type: 'button', value }], container: { message_ts: '1.2' } }),
  },
  telegram: {
    recipient: '42', make: (fetchImpl) => createTelegramTransport({ fetchImpl }),
    buttons: (body) => body.reply_markup.inline_keyboard.flat().map((one: any) => ({
      label: one.text, payload: one.callback_data, red: one.style === 'danger' })),
    press: (data) => ({ update_id: 1, callback_query: { id: 'c', data, from: { id: 42, is_bot: false }, message: { message_id: 7 } } }),
  },
  discord: {
    recipient: '99', make: (fetchImpl) => createDiscordTransport({ fetchImpl }),
    buttons: (body) => body.components.flatMap((row: any) => row.components).map((one: any) => ({
      label: one.label, payload: one.custom_id, red: one.style === 4 })),
    press: (custom_id) => ({ id: 'i', type: 3, channel_id: '99', user: { id: '5' }, data: { custom_id, component_type: 2 }, message: { id: '8' } }),
  },
  whatsapp: {
    recipient: encodeWhatsAppAddress('100', '200'), make: (fetchImpl) => createWhatsAppTransport({ fetchImpl }),
    buttons: (body) => body.interactive.action.buttons.map((one: any) => ({ label: one.reply.title, payload: one.reply.id, red: false })),
    press: (id) => ({ entry: [{ changes: [{ value: { messages: [{ from: '200', id: 'w', type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } }] } }] }] }),
  },
};
const names = Object.keys(apps) as (keyof typeof apps)[];

const sending = async (name: keyof typeof apps, options: readonly OutboundPromptOption[]):
Promise<{ result: TransportSendResult; buttons: Button[]; transport: InteractiveTransport }> => {
  const app = apps[name];
  let body: unknown;
  const transport = app.make((async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ok: true, ts: '1.2', id: '8', result: { message_id: 7 }, messages: [{ id: 'w' }] }), { status: 200 });
  }) as typeof fetch);
  const prompt: OutboundPrompt = { recipient: app.recipient, token: 't', text: 'What it asks', correlation_id: 'ask-1', options };
  const result = await transport.sendPrompt(prompt);
  return { result, buttons: body === undefined ? [] : app.buttons(body), transport };
};
const QUESTION: readonly OutboundPromptOption[] = [
  { id: 'always', label: 'Confirm: Always', press: 'confirmed' }, { id: 'back', label: 'Back', press: 'back' },
];

describe('what a button carries', () => {
  it('comes back as the button it was', () => {
    expect(decodeChoice(encodeChoice('ask-1', 'approve'))).toEqual({ correlation_id: 'ask-1', option_id: 'approve' });
    expect(decodeChoice(encodeChoice('ask-1', 'a|b', 'confirmed'))).toEqual({ correlation_id: 'ask-1', option_id: 'a|b', press: 'confirmed' });
    expect(decodeChoice(encodeChoice('ask-1', 'approve', 'back'))).toEqual({ correlation_id: 'ask-1', option_id: '', press: 'back' });
  });

  it('⛔ an answer whose own id looks like one of the two is still that answer, and not confirmed', () => {
    for (const id of ['|approve', 'back', 'confirmed', 'ask-1|approve', 'approve|']) {
      expect(decodeChoice(encodeChoice('ask-1', id))).toEqual({ correlation_id: 'ask-1', option_id: id });
    }
  });

  it('⛔ takes nothing else for a button of ours', () => {
    for (const data of ['', '|', '||', '|||', 'approve', '|approve', '||approve', 'ask-1|', '||ask-1|approve']) {
      expect(decodeChoice(data), JSON.stringify(data)).toBeNull();
    }
  });

  it('costs one byte more than the answer: Telegram has 64', () => {
    expect(encodeChoice('ask-1', 'approve', 'confirmed').length - encodeChoice('ask-1', 'approve').length).toBe(1);
  });
});

describe.each(names)('%s', (name) => {
  it('sends the two buttons of the question, and each comes back as itself', async () => {
    const { result, buttons, transport } = await sending(name, QUESTION);
    expect(result.ok).toBe(true);
    expect(buttons.map((one) => one.label)).toEqual(['Confirm: Always', 'Back']);
    const [confirm, back] = buttons.map((one) => transport.parseInboundChoice(apps[name].press(one.payload)));
    expect(confirm).toMatchObject({ correlation_id: 'ask-1', option_id: 'always', press: 'confirmed' });
    expect(back).toMatchObject({ correlation_id: 'ask-1', option_id: '', press: 'back' });
  });

  it('⛔ colours the second tap alone, never an answer', async () => {
    const answers = await sending(name, [{ id: 'approve', label: 'Approve', confirm: 'Sure?' }, { id: 'deny', label: 'Deny' }]);
    expect(answers.buttons.map((one) => one.red)).toEqual([false, false]);
    // WhatsApp's buttons have no colour.
    expect((await sending(name, QUESTION)).buttons.map((one) => one.red)).toEqual([name !== 'whatsapp', false]);
  });

  it('⛔ an answer’s own first tap never comes back as confirmed, unless the app asked by itself', async () => {
    const { buttons, transport } = await sending(name, [{ id: 'always', label: 'Always', confirm: 'Sure?' }, { id: 'approve', label: 'Approve' }]);
    const [asked, plain] = buttons.map((one) => transport.parseInboundChoice(apps[name].press(one.payload)));
    expect(plain).not.toHaveProperty('press');
    // Slack shows its own question and sends the press only after "Confirm".
    expect(asked?.press).toBe(name === 'slack' ? 'confirmed' : undefined);
    expect(buttons.map((one) => one.native !== undefined)).toEqual([name === 'slack', false]);
  });
});

describe('a vendor’s longest button', () => {
  const caps = { slack: 75, discord: 80, whatsapp: 20 } as const;
  it.each(Object.keys(caps) as (keyof typeof caps)[])('%s: the question’s button takes its short words, only where the long ones do not fit', async (name) => {
    const label = `Confirm: ${'x'.repeat(caps[name] - 9)}`;
    const words = async (text: string) => (await sending(name, [{ id: 'always', label: text, short_label: 'Confirm', press: 'confirmed' }])).buttons[0]?.label;
    expect(await words(label)).toBe(label);
    expect(await words(`${label}x`)).toBe('Confirm');
  });

  it.each(['discord', 'whatsapp'] as const)('⛔ %s refuses an answer that does not fit: its words are never cut or swapped', async (name) => {
    const { result, buttons } = await sending(name, [{ id: 'always', label: 'x'.repeat(caps[name] + 1) }]);
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
    expect(buttons).toEqual([]);
  });
});

it('Slack’s question names the answer, says why, and has a button for yes and one for no', async () => {
  const { buttons } = await sending('slack', [{ id: 'always', label: 'Always allow on youtube.com', confirm: 'This allows more than this one time.' }]);
  expect(buttons[0]?.native).toEqual({
    title: { type: 'plain_text', text: 'Always allow on youtube.com?' },
    text: { type: 'plain_text', text: 'This allows more than this one time.' },
    confirm: { type: 'plain_text', text: 'Confirm' }, deny: { type: 'plain_text', text: 'Cancel' }, style: 'danger',
  });
});
