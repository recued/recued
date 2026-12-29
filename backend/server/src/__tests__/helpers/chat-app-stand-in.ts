/** A person's chat with Recued in Slack, Telegram, Discord or Teams, as that app keeps it: its messages with their buttons,
 *  which an edit changes and a tap sends back. In place of the vendor's API behind the real connections, so what a test
 *  taps is what Recued really sent. */

export type ChatAppName = 'slack' | 'telegram' | 'discord' | 'teams';
export interface ShownButton {
  readonly label: string;
  readonly payload: string;
  readonly red: boolean;
  /** Slack: the app's own question, shown before the tap is sent. */
  readonly window?: { readonly title: string; readonly text: string };
}
export interface ShownMessage { readonly id: string; text: string; buttons: ShownButton[]; edits: number }

const REFUSED: Record<ChatAppName, () => Response> = {
  slack: () => Response.json({ ok: false, error: 'edit_window_closed' }),
  telegram: () => Response.json({ ok: false, error_code: 400, description: "Bad Request: message can't be edited" }, { status: 400 }),
  discord: () => Response.json({ code: 10008, message: 'Unknown Message' }, { status: 404 }),
  teams: () => Response.json({ error: { code: 'Forbidden', message: 'no' } }, { status: 403 }),
};

export const createChatApp = (vendor: ChatAppName, numbered: { last: number } = { last: 0 }) => {
  const messages: ShownMessage[] = [];
  /** What a tap was told beside the message: Telegram's toast, or Slack's or Discord's line that only the presser sees. */
  const told: string[] = [];
  const refuse = { edits: false, all: false };

  const read = (url: string, body: any): { id?: string; text: string; buttons: ShownButton[] } => {
    if (vendor === 'slack') {
      const blocks: any[] = body.blocks ?? [];
      return { ...(body.ts ? { id: String(body.ts) } : {}), text: blocks.filter((b) => b.type === 'section').map((b) => b.text.text).join('\n'),
        buttons: blocks.filter((b) => b.type === 'actions').flatMap((b) => b.elements).map((b: any) => ({ label: b.text.text, payload: b.value,
          red: b.style === 'danger', ...(b.confirm ? { window: { title: b.confirm.title.text, text: b.confirm.text.text } } : {}) })) };
    }
    if (vendor === 'telegram') return { ...(body.message_id ? { id: String(body.message_id) } : {}), text: body.text,
      buttons: (body.reply_markup?.inline_keyboard ?? []).flat().map((b: any) => ({ label: b.text, payload: b.callback_data, red: b.style === 'danger' })) };
    if (vendor === 'discord') {
      const id = /\/messages\/(\w+)$/.exec(url)?.[1];
      return { ...(id ? { id } : {}), text: body.content,
        buttons: (body.components ?? []).flatMap((row: any) => row.components).map((b: any) => ({ label: b.label, payload: b.custom_id, red: b.style === 4 })) };
    }
    return { text: body.body.content, buttons: [] };
  };

  const fetchImpl = (async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (url.endsWith('/answerCallbackQuery') || url.startsWith('https://hooks.slack.com/')) {
      if (typeof body.text === 'string') told.push(body.text);
      return Response.json({ ok: true, result: true });
    }
    // Discord: a follow-up to the press. Without the flag it is a message like any other, which the whole channel reads.
    if (url === 'https://discord.com/api/v10/webhooks/900/press' && body.flags === 64) {
      told.push(String(body.content));
      return Response.json({ id: 'followed-up' });
    }
    const { id, text, buttons } = read(url, body);
    if (refuse.all || (id !== undefined && refuse.edits)) return REFUSED[vendor]();
    let shown = messages.find((message) => message.id === id);
    if (id !== undefined && shown === undefined) return REFUSED[vendor]();
    if (shown === undefined) {
      numbered.last += 1;
      shown = { id: String(numbered.last), text, buttons, edits: 0 };
      messages.push(shown);
    } else {
      if (vendor === 'telegram' && shown.text === text && JSON.stringify(shown.buttons) === JSON.stringify(buttons)) {
        return Response.json({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }, { status: 400 });
      }
      Object.assign(shown, { text, buttons, edits: shown.edits + 1 });
    }
    return Response.json({ ok: true, ts: shown.id, id: shown.id, result: { message_id: Number(shown.id) } });
  }) as typeof fetch;

  /** That button's press, as the vendor sends it to Recued. */
  const pressOf = (message: ShownMessage, payload: string): unknown => vendor === 'slack'
    ? { type: 'block_actions', user: { id: 'owner' }, channel: { id: 'C1' }, actions: [{ type: 'button', value: payload }],
      container: { message_ts: message.id }, response_url: 'https://hooks.slack.com/actions/T/1/x' }
    : vendor === 'telegram' ? { update_id: 1, callback_query: { id: 'cb', data: payload, from: { id: 1001, is_bot: false },
      message: { message_id: Number(message.id), chat: { id: 'owner-chat' } } } }
      : { id: 'in', type: 3, application_id: '900', token: 'press', channel_id: '777', user: { id: 'owner' },
        data: { custom_id: payload, component_type: 2 }, message: { id: message.id } };
  /** A message the owner typed in Teams. */
  const typed = (text: string): unknown => ({ id: 'm', chatId: '19:owner@unq.gbl.spaces', from: { user: { id: 'owner' } }, body: { contentType: 'text', content: text } });

  return { messages, told, refuse, fetchImpl, pressOf, typed, last: () => messages.at(-1)! };
};
