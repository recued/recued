/** 2026-12-25 — the words an approval shows for an email written in HTML (`mailHtmlWords`), against the HTML standard's own
 *  reading of the same source. An AI can have written it, badly or on purpose, and a tag that ends somewhere else for a mail
 *  app than for Recued hides a sentence from whoever says yes. So thousands of broken emails are put together from the pieces
 *  that make the two differ: every word a reader sees and every address a link leads to stands in what is shown. */
import { mailHtmlWords } from '@recued/contracts';
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';

interface Node { readonly nodeName: string; readonly tagName?: string; readonly namespaceURI?: string; readonly value?: string;
  readonly attrs?: readonly { readonly name: string; readonly value: string }[]; readonly childNodes?: readonly Node[] }

/** The same numbers on every run. */
const numbers = (from: number) => (): number => {
  from = (from + 0x6d2b79f5) >>> 0;
  let x = Math.imul(from ^ (from >>> 15), 1 | from);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
};

/** `#` is a word or a number of its own in each email. */
const PIECES = [' wo#x ', 'wo#x', '<b>', '</b>', '<p>', '</p>', '<br/>', '<div>', '</div>', '<p class="a">wo#x</p>', '<a href="https://s#.example/p">wo#x</a>',
  "<a href='https://s#.example/p'>", '</a>', '<a href=https://s#.example/p>wo#x', '<a title="x>y" href="https://s#.example/">wo#x</a>', '<!-- wo#x -->', '<!-->', '<!--->',
  '<!--', '-->', '<!-- wo#x --!>', '<!-- wo#x -- >', '<!doctype html>', '<![CDATA[ wo#x ]]>', '<?xml wo#x ?>', '</>', '</ >', '</ wo#x>', '<', '>', '< b>', '<3', "<b title=it's>",
  '<b title="a', "<b title='a", '"', "'", '<b a=b=c>wo#x', '<b/title="x">', '<b "x>wo#x', '<b =x>wo#x', '<style>.a{color:red}/*wo#x*/</style>', '<style>', '</style>', '</style >',
  '</STYLE/x>', '</styles>', '<style/>', '<style>wo#x {}</style>', '<style>p{color:wo#x}</style>', '<script>if(a<b)say("wo#x")</script>', '<script>', '</script>', '<title>wo#x</title>',
  '<title>', '</title>', '<textarea>wo#x</textarea>', '<textarea>', '</textarea>', '<xmp>', '</xmp>', '<plaintext>', '<table><tr><td>wo#x</td><td>wo#x</td></tr></table>',
  '<table>wo#x<tr>', '</table>', '<select><option>wo#x<option>wo#x</select>', '<select>', '</select>', '<svg><text>wo#x</text></svg>', '<svg>', '</svg>', '<math><mi>wo#x</mi></math>',
  '<math>', '</math>', '<desc>', '<foreignObject>', '<mi>', '<noscript>wo#x</noscript>', '<template>wo#x</template>', '<pre>\nwo#x\n  wo#x</pre>', '<ul><li>wo#x<li>wo#x</ul>',
  '<img alt="wo#x" src="https://p#.example/i.png">', '<!--[if mso]>wo#x<![endif]-->', '&lt;b&gt;', '&#60;', '&nbsp;', '</body>wo#x', '<frameset>', '<button>wo#x</button>'];
const UNSEEN = new Set(['style', 'script', 'title', 'template', 'iframe', 'noembed', 'noframes', 'noscript']);

/** What a reader sees of it, words and the places that links and pictures lead to. */
const seenIn = (node: Node, into: string[]): string[] => {
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === '#text') into.push(child.value ?? '');
    if (child.tagName === undefined || (UNSEEN.has(child.tagName) && child.namespaceURI === 'http://www.w3.org/1999/xhtml')) continue;
    const told = child.tagName === 'a' ? ['href'] : child.tagName === 'img' ? ['src', 'alt'] : [];
    into.push(...(child.attrs ?? []).filter(({ name }) => told.includes(name)).map(({ value }) => value));
    seenIn(child, into);
  }
  return into;
};

describe('the words an approval shows for an email written in HTML', () => {
  it('hold every word a reader sees and every address a link leads to, however broken the source is', () => {
    const next = numbers(22); let compared = 0;
    for (let email = 0; email < 6_000; email += 1) {
      let word = 0;
      const html = Array.from({ length: 2 + Math.floor(next() * 14) }, () => PIECES[Math.floor(next() * PIECES.length)]!).join('').replace(/#(?!\d)/gu, () => String(word += 1));
      const seen = seenIn(parse(html) as unknown as Node, []).join(' ').match(/wo\d+x|https:\/\/[sp]\d+\.example/gu) ?? [], shown = mailHtmlWords(html);
      compared += seen.length;
      expect(seen.filter((one) => !shown.includes(one)), html).toEqual([]);
    }
    expect(compared).toBeGreaterThan(10_000);
  });
});
