/** 2026-12-25 — an email written in HTML, as the person who says yes to it reads it: its words, a line where the HTML
 *  breaks one, and after each link and picture the address it goes to. The approval pages showed them its source.
 *
 *  ⛔ NO WORDS OF THE EMAIL ARE LEFT OUT. An AI can have written it, and what an AI wrote is never only in a fold (D-270):
 *  text that the HTML itself hides (white on white, `display: none`) reads like any other. What stands where a mail app may
 *  show nothing of it follows under a line of its own: a comment, a title, a script, the text of a style, the text of an
 *  attribute (`UNSEEN_LINE`). So does every web address the words do not name: a style can load one too. Only names (of a
 *  tag, a class, a font) and a style's rules are in the source alone, which whoever shows this keeps folded beside it.
 *
 *  ⚠ A tag ends where a mail app ends it (HTML's own rules for attributes and comments): `title=it's>` closes at its
 *  `>`, and `<!-->` is a whole comment. Read by a looser rule, words a reader sees would be missing here.
 *
 *  ⛔ Linear time, on text from anyone: one pass forward, and a mark that is not found is not looked for again. Display
 *  only, never put back into a page as HTML. */
import { readUnseenLetters, unseenInBrief, unseenLettersNote, type UnseenLetters } from '../unseen-letters.js';

/** The named characters people's languages use, `&nbsp;` (160) to `&yuml;` (255) in their order, and the signs beside them. */
const LATIN = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para '
  + 'middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml '
  + 'Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave '
  + 'aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde '
  + 'ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const NAMED: ReadonlyMap<string, string> = new Map([
  ...LATIN.map((name, at): [string, string] => [name, String.fromCodePoint(160 + at)]),
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['ndash', '–'], ['mdash', '—'], ['hellip', '…'], ['lsquo', '‘'],
  ['rsquo', '’'], ['sbquo', '‚'], ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['bull', '•'], ['euro', '€'], ['trade', '™'],
  ['rarr', '→'], ['larr', '←'], ['check', '✓'], ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '], ['zwnj', '\u200c'], ['zwj', '\u200d'],
]);
/** Entities as their characters; one this does not know stays as it is written. */
const decode = (text: string): string => text.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z][a-z0-9]{1,30}));?/giu, (whole, hex?: string, dec?: string, name?: string) => {
  if (name !== undefined) return whole.endsWith(';') ? NAMED.get(name) ?? whole : whole;
  const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
  return code >= 32 && code <= 0x10ffff && !(code >= 0x7f && code < 0xa0) && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : [9, 10, 13].includes(code) ? ' ' : whole;
});

interface Tag { readonly name: string; readonly closing: boolean; readonly attributes: ReadonlyMap<string, string>; readonly end: number;
  /** What no mail app reads in it: a name without a value, and the value of an attribute that is there twice. */
  readonly loose: readonly string[] }
const SPACE = /[\t\n\f\r ]/u;
/** The next place of a mark at or after a position that only grows: what was not found once is not searched for again. */
const finder = (html: string, mark: RegExp): ((from: number) => RegExpExecArray | null) => {
  const search = new RegExp(mark.source, 'giu');
  let searched: { readonly from: number; readonly found: RegExpExecArray | null } | undefined;
  return (from) => {
    if (searched === undefined || from < searched.from || (searched.found !== null && searched.found.index < from)) {
      search.lastIndex = from;
      searched = { from, found: search.exec(html) };
    }
    return searched.found;
  };
};
/** The tag whose `<` is at `start`, read as HTML reads it; undefined when nothing closes it. */
const tagAt = (html: string, start: number): Tag | undefined => {
  const closing = html[start + 1] === '/';
  let i = start + (closing ? 2 : 1);
  const read = (until: RegExp): string => { const from = i; while (i < html.length && !until.test(html[i]!)) i += 1; return html.slice(from, i); };
  const name = read(/[\t\n\f\r />]/u).toLowerCase();
  const attributes = new Map<string, string>(), loose: string[] = [];
  while (i < html.length) {
    while (i < html.length && (SPACE.test(html[i]!) || html[i] === '/')) i += 1;
    if (html[i] === '>') return { name, closing, attributes, end: i + 1, loose };
    const from = i; i += 1;
    read(/[\t\n\f\r />=]/u);
    const key = html.slice(from, i).toLowerCase();
    while (i < html.length && SPACE.test(html[i]!)) i += 1;
    if (html[i] !== '=') { loose.push(key); continue; }
    i += 1;
    while (i < html.length && SPACE.test(html[i]!)) i += 1;
    const quote = html[i];
    let value = '';
    if (quote === '"' || quote === "'") {
      const end = html.indexOf(quote, i + 1);
      if (end === -1) return undefined;
      value = html.slice(i + 1, end); i = end + 1;
    } else value = read(/[\t\n\f\r >]/u);
    if (attributes.has(key)) loose.push(decode(value)); else attributes.set(key, decode(value).trim());
  }
  return undefined;
};

/** Elements that start and end a line. */
const LINES = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'aside', 'main', 'nav', 'form', 'fieldset', 'table', 'caption', 'tr',
  'ul', 'ol', 'dl', 'dt', 'dd', 'li', 'pre', 'blockquote', 'figure', 'figcaption', 'address', 'center', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** Elements with an empty line around them. */
const PARAGRAPHS = new Set(['p', 'blockquote', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** A web address, in the source and in the words alike: what stands around one is no part of it. */
const ADDRESS = /(?:https?:)?\/\/[^\s"'<>()[\]]+/giu;

/** Attributes that say how a part looks, what it is called or what kind it is, and plain switches. What any other one holds is
 *  text, and one without a value that nobody knows is a word: a quote left open makes names of what follows it. */
const LAYOUT = new Set(('style class id name width height align valign bgcolor border bordercolor cellpadding cellspacing colspan rowspan color face size '
  + 'dir lang xml:lang role target rel type media charset http-equiv start hspace vspace nowrap noshade clear hreflang tabindex scope headers rules frame '
  + 'sizes loading decoding crossorigin referrerpolicy for method enctype aria-hidden aria-labelledby aria-describedby '
  + 'itemscope itemprop itemtype autofocus hidden disabled checked selected readonly required multiple open reversed controls autoplay loop muted compact ismap x-apple-data-detectors').split(' '));
/** What a page tells a mail app about itself, by the name of its `<meta>`. */
const ABOUT_ITSELF = new Set(['viewport', 'content-type', 'x-ua-compatible', 'format-detection', 'color-scheme', 'supported-color-schemes',
  'x-apple-disable-message-reformatting']);
/** The text a style holds: its comments, what it writes itself (`content: "…"`, or a name that such a rule can use), and in a
 *  whole style what is no rule of it. */
const styleTexts = (css: string, whole: boolean): string[] => {
  const texts: string[] = [];
  let rules = '';
  for (let i = 0; i < css.length;) {
    const start = css.indexOf('/*', i), end = start === -1 ? -1 : css.indexOf('*/', start + 2);
    rules += css.slice(i, start === -1 ? css.length : start);
    if (start !== -1) texts.push(css.slice(start + 2, end === -1 ? css.length : end));
    i = end === -1 ? css.length : end + 2;
  }
  for (const found of rules.matchAll(/(?:content|--[\w-]{1,60})\s{0,9}:\s{0,9}(?:"([^"]*)"|'([^']*)')/giu)) texts.push(found[1] ?? found[2]!);
  if (whole) for (const part of rules.split('}')) {
    if (!part.includes('{')) for (const line of part.split(';')) if (!line.trimStart().startsWith('@')) texts.push(line);
  }
  return texts;
};
/** A text without the letters that draw nothing on a screen (`unseen-letters.ts`). */
const seen = (text: string): string => readUnseenLetters(text)?.plain ?? text;

/** A link whose words are its address already: "example.com" leads to "https://example.com/". */
const saysItself = (words: string, href: string): boolean => {
  const plain = (address: string): string => address.trim().replace(/\/$/u, '');
  return ['', 'https://', 'http://', 'mailto:', 'tel:'].some((start) => plain(start + words.trim()) === plain(href));
};

/** What an approval calls the source of an email written in HTML, folded beside its words. */
export const MAIL_SOURCE_LABEL = 'Body, exactly as it is sent (HTML)';

/** Stands above what the source says where a mail app may show nothing of it. */
const UNSEEN_LINE = 'Also in it, where a reader may not see it:';

/** What an email written in HTML says: to a reader, in letters that draw nothing, where a reader may not see it, and every
 *  other web address it holds. */
interface MailHtml { readonly text: string; readonly drawn: UnseenLetters | null; readonly also: readonly string[]; readonly others: readonly string[] }

export const mailHtmlWords = (html: string): string => { const { drawn, ...read } = readMailHtml(html); return asWords(read, drawn === null ? [] : [unseenLettersNote(drawn)]); };

/** The same for a short line (`splitUnseen`): what its letters hide stands apart, so that no cut of the words takes it away. */
export const splitMailHtml = (html: string): { readonly shown: string; readonly hidden?: string } => {
  const { drawn, ...read } = readMailHtml(html);
  return { shown: asWords(read), ...(drawn === null ? {} : { hidden: unseenInBrief(drawn) }) };
};

const asWords = ({ text, also, others }: Omit<MailHtml, 'drawn'>, first: readonly string[] = []): string => [
  text === '' ? '(No words)' : text,
  ...(first.length + also.length > 0 ? [`${UNSEEN_LINE}\n${[...first, ...also].join('\n')}`] : []),
  ...(others.length > 0 ? [`Other web addresses in it:\n${others.join('\n')}`] : []),
].join('\n\n');

const readMailHtml = (html: string): MailHtml => {
  const commentEnd = finder(html, /--!?>/u), tagEnd = finder(html, />/u);
  /** Elements whose text no mail app shows. */
  const unseen: Readonly<Record<string, (from: number) => RegExpExecArray | null>> = {
    style: finder(html, /<\/style/u), script: finder(html, /<\/script/u), title: finder(html, /<\/title/u) };
  /** Elements in which nothing is a tag: a reader sees what stands there as it is written. */
  const written: Readonly<Record<string, (from: number) => RegExpExecArray | null>> = {
    textarea: finder(html, /<\/textarea/u), xmp: finder(html, /<\/xmp/u), plaintext: () => null };
  /** In a drawing, a formula and a list to choose from, a style and a title are words like any other. Where one of them ends is
   *  hard to say in a broken source, so whatever follows its start is read so. */
  let foreign = false;
  const out: string[] = [];
  /** Line ends since the last word. */
  let ends = 0;
  const say = (words: string): void => {
    out.push(words); if (seen(words).trim() !== '') ends = 0;
  };
  /** What the source says where a mail app may show nothing of it. A size, a colour or a plain switch says nothing. */
  const unseenTexts = new Set<string>();
  const keep = (text: string): void => {
    const line = text.replace(/[\s\u00a0]+/gu, ' ').trim();
    if (/\p{L}{2}|\d{4}/u.test(line.replace(ADDRESS, '')) && !/^(?:true|false|yes|no|auto|none|left|right|center|top|bottom|middle|data:image\/\S*)$/iu.test(line)) unseenTexts.add(line);
  };
  const lineEnds = (least: number): void => { for (; ends < least; ends += 1) out.push('\n'); };
  const named = new Set<string>();
  let link: { readonly href: string; readonly at: number } | undefined;
  const endLink = (): void => {
    if (link === undefined) return;
    if (saysItself(out.slice(link.at).join(''), link.href)) for (const address of link.href.match(ADDRESS) ?? []) named.add(address);
    else say(` (${link.href})`);
    link = undefined;
  };
  let kept = 0;
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    const words = html.slice(i, open === -1 ? html.length : open);
    if (words !== '') say(kept > 0 ? decode(words.replace(/\r\n?/gu, '\n')) : decode(words).replace(/[\t\n\f\r ]+/gu, ' '));
    if (open === -1) break;
    const next = html[open + 1] ?? '';
    if (html.startsWith('<!--', open)) {
      // Outlook on a computer shows what stands between `<!--[if mso]>` and `<![endif]-->`: it reads as the email's own.
      const outlook = /^\s{0,9}\[if\b[^\]<>]{0,60}\]>/iu.exec(html.slice(open + 4, open + 90));
      if (outlook !== null) { i = open + 4 + outlook[0].length; continue; }
      const none = /^-?>/u.exec(html.slice(open + 4, open + 6)), end = none === null ? commentEnd(open + 4) : null;
      if (end !== null) keep(html.slice(open + 4, end.index));
      // One that never ends is no comment here: what follows is read, not dropped.
      i = none !== null ? open + 4 + none[0].length : end === null ? open + 4 : end.index + end[0].length;
      continue;
    }
    // A declaration, or a closing tag with no name: up to its `>`, as every mail app reads it.
    if (next === '!' || next === '?' || (next === '/' && !/[a-z]/iu.test(html[open + 2] ?? ''))) {
      const end = tagEnd(open)?.index ?? open, inside = html.slice(open + 2, end);
      if (!/^(?:doctype\b|\[(?:if\b|endif))/iu.test(inside.trimStart())) keep(inside);
      i = end + 1; continue;
    }
    if (!/[a-z/]/iu.test(next)) { say('<'); i = open + 1; continue; }
    const tag = tagAt(html, open);
    // Nothing closes it: the rest as it is written.
    if (tag === undefined) { say(html.slice(open)); break; }
    i = tag.end;
    // A name no element has: a sign in the middle of the words made a tag of them.
    if (/[^\w:.-]/u.test(tag.name)) keep(tag.name);
    if (!tag.closing) {
      for (const [key, value] of tag.attributes) {
        if (/[^\w:.@-]/u.test(key)) keep(key);
        if (key === 'style') for (const text of styleTexts(value, false)) keep(text);
        const said = LAYOUT.has(key) || key.startsWith('xmlns') || (tag.name === 'a' && key === 'href') || (tag.name === 'img' && (key === 'src' || key === 'alt'))
          || (tag.name === 'meta' && key === 'content' && ABOUT_ITSELF.has((tag.attributes.get('name') ?? tag.attributes.get('http-equiv') ?? '').toLowerCase()));
        if (!said) keep(value);
      }
      for (const text of tag.loose) if (!LAYOUT.has(text)) keep(text);
    }
    if (['svg', 'math', 'select'].includes(tag.name)) foreign = true;
    if (Object.hasOwn(written, tag.name) && !tag.closing) {
      const end = written[tag.name]!(i)?.index ?? html.length, inside = html.slice(i, end).replace(/\r\n?/gu, '\n');
      say(tag.name === 'textarea' ? decode(inside) : inside);
      i = end;
      continue;
    }
    if (Object.hasOwn(unseen, tag.name) && !tag.closing && !foreign) {
      const end = unseen[tag.name]!(i)?.index;
      // Never closed: read on, so that nothing behind it is dropped.
      if (end !== undefined) {
        const inside = html.slice(i, end);
        if (tag.name === 'style') for (const text of styleTexts(inside, true)) keep(text); else keep(tag.name === 'title' ? decode(inside) : inside);
        i = end;
      }
      continue;
    }
    if (tag.name === 'pre') kept = Math.max(0, kept + (tag.closing ? -1 : 1));
    if (tag.name === 'a') {
      endLink();
      const href = tag.attributes.get('href') ?? '';
      if (!tag.closing && href !== '' && !href.startsWith('#')) link = { href, at: out.length };
    } else if (tag.name === 'img' && !tag.closing) {
      const alt = tag.attributes.get('alt') ?? '', src = tag.attributes.get('src') ?? '';
      say(` [picture${alt === '' ? '' : ` “${alt}”`}${src === '' || /^(?:cid|data):/iu.test(src) ? '' : `: ${src}`}]`);
    } else if (tag.name === 'br') lineEnds(ends + 1);
    else if (tag.name === 'td' || tag.name === 'th') out.push(' ');
    else if (LINES.has(tag.name)) { lineEnds(PARAGRAPHS.has(tag.name) ? 2 : 1); if (tag.name === 'li' && !tag.closing) out.push('• '); }
  }
  endLink();
  const read = out.join('').split('\n').map((line) => line.replace(/[ \u00a0]+/gu, ' ').trim()).join('\n').replace(/\n{3,}/gu, '\n\n').trim();
  // Read as one: a sign may stand in one element and the next in another.
  const drawn = readUnseenLetters([read, ...unseenTexts].join('\n'));
  const text = seen(read);
  // What is a line of the words already is not said again.
  const lines = new Set(text.split('\n')), also = [...unseenTexts].map(seen).filter((line) => !lines.has(line));
  // Every other web address the source holds. Those that name a kind of document are opened by nothing.
  const source = decode(html.replace(/<!doctype[^<>]*>/giu, ' ').replace(/\sxmlns(?::[\w-]+)?\s{0,9}=\s{0,9}(?:"[^"]*"|'[^']*')/giu, ' '));
  for (const said of [text, drawn?.says ?? '', ...also]) for (const address of said.match(ADDRESS) ?? []) named.add(address);
  const others = [...new Set(source.match(ADDRESS) ?? [])].filter((address) => /\/\/[^/]*[a-z0-9]/iu.test(address) && !named.has(address));
  return { text, drawn, also, others };
};
