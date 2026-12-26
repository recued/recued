/** A web address on a result page, as a link: `docs.google.com/…/edit`.
 *
 *  ⛔ WHY. Until 2026-12-25 it was plain text, which nobody could click or tap. On a phone a Google Sheets address made its column
 *  twice as wide as the screen.
 *
 *  In an AI answer on either surface, only the destination of a Markdown link
 *  comes here. The model's words stay outside the anchor. */
import { e } from './escape.js';
import type { RenderContext } from './types.js';

/** The longest rest of an address that stands behind the name of its site. */
const ROOM = 30;

/** `%20` is a space and `%C3%BC` a "ü". What nobody sees, or what turns the letters behind it around, stays a code. */
const readable = (rest: string): string => {
  try {
    const read = decodeURI(rest);
    return /[\p{Cc}\p{Cf}]/u.test(read) ? rest : read;
  } catch { return rest; }
};

/** All of it when it is short, else its end, which tells the page of one row from that of the next. */
const restWords = (rest: string): string => {
  if (rest.length <= ROOM) return rest === '/' ? '' : rest;
  const path = rest.replace(/[?#].*$/u, '').replace(/\/+$/u, '');
  if (path.length < ROOM) return `${path || '/'}…`;
  const end = [...path.slice(path.lastIndexOf('/'))];
  return `/…${end.length > ROOM - 2 ? `${end.slice(0, ROOM - 3).join('')}…` : end.join('')}`;
};

/** `null` for a text that is anything else than one https address. */
export const renderWebLink = (text: string): string | null => {
  if (!/^https:\/\/[^\s/\\]\S*$/iu.test(text)) return null;
  let address: URL;
  try { address = new URL(text); } catch { return null; }
  const { href, host, username, password, pathname, search, hash } = address;
  // `https://bank.example@other.example` opens the second one. The site named here is always the one that opens, in full.
  if (username !== '' || password !== '') return null;
  return `<a class="web-link" href="${e(href)}" target="_blank" rel="noopener noreferrer" title="${e(href)}">${
    e(host.replace(/^www\./u, ''))}<wbr>${e(restWords(readable(pathname + search + hash)))}</a>`;
};

/** A value on a visitor's page. What is one address is a link there too, as they could only copy it. */
export const textOrLink = (text: string, context: RenderContext): string =>
  (context.audience === 'public' ? renderWebLink(text.trim()) : null) ?? e(text);
