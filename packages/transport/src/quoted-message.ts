import type { QuotedMessage } from './types.js';

/** A message a vendor gives back, as {@link QuotedMessage}. `titled` matches one its transport sent with a title: the
 *  title, then the text. Undefined when the vendor names no sender or gives no text (a picture, a deleted message). */
export const quotedMessage = (from: unknown, body: unknown, titled: RegExp, sent_at: number): QuotedMessage | undefined => {
  if ((typeof from !== 'string' && typeof from !== 'number') || typeof body !== 'string' || body.trim().length === 0) return undefined;
  const parts = titled.exec(body);
  return {
    from: String(from),
    ...(parts === null ? { text: body } : { title: parts[1]!, text: parts[2]! }),
    ...(Number.isFinite(sent_at) ? { sent_at: Math.round(sent_at) } : {}),
  };
};
