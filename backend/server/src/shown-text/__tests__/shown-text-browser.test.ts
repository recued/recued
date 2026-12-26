/** D-421 — does Recued read what a browser shows? A real Chrome is asked.
 *
 *  400 emails, made up by a seeded generator out of what senders hide words
 *  with, tags left open and rules that contradict each other. Chrome lays each
 *  one out; for every word the test looks up where it stands, how large it is
 *  and in which colour on which. Then Recued reads the same email.
 *
 *  ⚠ Not every word can agree: only a layout knows that a box without height
 *  stands in one that cuts. A sender can use that, so the share is held down
 *  here. Of 300,000 words over 10,000 such emails, 19 were read and not seen
 *  and 427 seen and not read (2026-12-22). A real email agrees word for word. */

import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { htmlShownText } from '../shown-text.js';

const DECLARATIONS = [
  'display:none', 'display:block', 'display:inline', 'display:inline-block', 'display:nonsense', 'display:none!important', 'display:block !important',
  'visibility:hidden', 'visibility:visible', 'visibility:collapsed', 'opacity:0', 'opacity:.2', 'opacity:1',
  'font-size:0', 'font-size:1px', 'font-size:14px', 'font-size:2em', 'font-size:14', 'font-size:-3px', 'font:0/0 a', 'font:14px Arial', 'font:14px', 'font:bold 12pt/1.5 "Open Sans",Arial',
  'color:#fff', 'color:white', 'color:#333', 'color:rgba(0,0,0,0)', 'color:rgb(255 255 255)', 'color:inherit', 'color:#ggg', 'color:hsl(0,0%,99%)', 'color:#eee', 'color:#bbb',
  'background:#fff', 'background:#222', 'background-color:#fefefe', 'background-color:rgba(0,0,0,.9)', 'background:none', 'background:url(x.png) #fff', 'background:bogus', 'background:#333 no-repeat center/cover', 'background-image:url(x.png)',
  'overflow:hidden', 'overflow:visible', 'max-height:0', 'height:0', 'height:1px', 'width:0', 'max-width:0', 'height:auto', 'max-height:-5px', 'max-height:0px;overflow:hidden', 'height:1px;width:1px;overflow:hidden',
  'position:absolute', 'position:relative', 'left:-9999px', 'top:-9999px', 'position:absolute;left:-9999px', 'text-indent:-9999px', 'margin-left:-9999px',
  'transform:scale(0)', 'transform:bogus', 'float:left', 'line-height:0', 'd\\69splay:none', 'display:/**/none', 'DISPLAY:NONE', '-webkit-text-fill-color:transparent', 'white-space:pre',
];
const SELECTORS = [
  '.a', '.b', '.c', '.a.b', 'p', 'div .a', 'div>.b', '.a+.b', '.a~.c', '#i', 'span', '.c:first-child', '.b:last-child', '[data-x]', '[data-x="1"]',
  'div:not(.a)', '.a,.zz', 'td', '*.c', 'b.a', '.a .b .c', ':not(.a, .b).c', 'body .a', 'font',
];
const AROUND_A_RULE = [
  '', '', '', '@media screen{', '@media (max-width:600px){', '@media only screen and (min-width:480px){', '@media print{', '@media (prefers-color-scheme:dark){',
  '@media not all{', '@supports (display:block){', '@media screen and (max-width:500px), print{',
];
const TAGS = ['div', 'div', 'p', 'span', 'span', 'b', 'font', 'a', 'table><tr><td', 'ul><li', 'h1', 'center', 'i', 'td', 'section', 'li', 'small', 'blockquote'];
const WRONG_ENDS = ['</div>', '</p>', '</span>', '</font>', '</b>'];

const emailsFrom = (seed: number, count: number): string[] => {
  let state = seed;
  let words = 0;
  const below = (limit: number): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  const pick = <T,>(from: readonly T[]): T => from[below(from.length)]!;
  const style = (): string => Array.from({ length: 1 + below(3) }, () => pick(DECLARATIONS)).join(';');
  const tag = (): readonly [string, string] => {
    const name = pick(TAGS);
    const attributes: string[] = [];
    if (below(3) === 0) attributes.push(`style='${style()}'`);
    if (below(2) === 1) attributes.push(`class="${pick(['a', 'b', 'c', 'a b', 'b c', 'a b c'])}"`);
    if (below(12) === 0) attributes.push('id=i');
    if (below(10) === 0) attributes.push('data-x=1');
    if (below(25) === 0) attributes.push('hidden');
    if (name === 'font' && below(2) === 1) attributes.push(`color=${pick(['white', '#ffffff', 'ffffff', '#333', 'red'])}`);
    if (name === 'a' && below(2) === 1) attributes.push('href=https://x.example/');
    if (/td|table/.test(name) && below(4) === 0) attributes.push(`bgcolor=${pick(['#222222', 'white', 'ffffff'])}`);
    return [`<${[name, ...attributes].join(' ')}>`, `</${name.split('><').pop()!}>`];
  };
  const inside = (depth: number): string => {
    let html = '';
    for (let left = 1 + below(3); left > 0; left--) {
      if (depth > 4 || below(3) === 0) { html += ` w${++words} `; continue; }
      const [start, end] = tag();
      html += start + inside(depth + 1) + (below(9) === 0 ? '' : below(14) === 0 ? pick(WRONG_ENDS) : end);
    }
    return html;
  };
  return Array.from({ length: count }, () => {
    const rules = Array.from({ length: below(5) }, () => {
      const around = pick(AROUND_A_RULE);
      return `${around}${pick(SELECTORS)}{${style()}}${around === '' ? '' : '}'}`;
    }).join('\n');
    return `<!DOCTYPE html><html><head><style>${rules}</style></head><body>${inside(0)}${inside(0)}</body></html>`;
  });
};

/** Runs in Chrome: the words a person sees in each email. */
const wordsSeen = (emails: readonly string[]): string[][] => {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = 'width:1024px;height:800px;border:0';
  document.body.append(frame);
  type Colour = [number, number, number, number];
  type Box = { left: number; top: number; right: number; bottom: number };
  const colourOf = (css: string): Colour => {
    const [red, green, blue, alpha] = css.match(/[\d.]+/g)!.map(Number);
    return [red!, green!, blue!, alpha ?? 1];
  };
  const over = (top: Colour, strength: number, under: Colour): Colour =>
    [0, 1, 2].map((at) => top[at]! * strength + under[at]! * (1 - strength)).concat(1) as Colour;
  const light = (colour: Colour): number => {
    const [red, green, blue] = colour.map((part) => { const share = part / 255; return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  return emails.map((email) => {
    const page = frame.contentDocument!;
    page.open(); page.write(email); page.close();
    const view = frame.contentWindow!;
    const seen: string[] = [];
    const texts = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode() as Text | null; node !== null; node = texts.nextNode() as Text | null) {
      const words = node.data.match(/w\d+/g);
      const own = node.parentElement!;
      if (words === null || own.tagName === 'STYLE') continue;
      const range = page.createRange();
      range.selectNodeContents(node);
      const look = view.getComputedStyle(own);
      let boxes: Box[] = [...range.getClientRects()]
        .map((box) => ({ left: box.left + view.scrollX, top: box.top + view.scrollY, right: box.right + view.scrollX, bottom: box.bottom + view.scrollY }))
        .filter((box) => box.right > Math.max(0, box.left) && box.bottom > Math.max(0, box.top));
      let solid = 1;
      let paper: Colour | null = [255, 255, 255, 1];
      const layers: Array<{ picture: boolean; colour: Colour }> = [];
      // A freely placed box is cut by the one it goes by, not by each around it.
      let free = false;
      for (let tag: HTMLElement | null = own; tag !== null; tag = tag.parentElement) {
        const style = view.getComputedStyle(tag);
        solid *= Number(style.opacity);
        layers.unshift({ picture: style.backgroundImage !== 'none', colour: colourOf(style.backgroundColor) });
        if (free && style.position !== 'static') free = false;
        const cuts = style.overflowX !== 'visible' || style.overflowY !== 'visible';
        if (cuts && !free && tag !== page.body && tag !== page.documentElement && !/^(?:inline$|contents|table)/.test(style.display)) {
          const edge = tag.getBoundingClientRect();
          boxes = boxes
            .map((box) => ({ left: Math.max(box.left, edge.left + view.scrollX), top: Math.max(box.top, edge.top + view.scrollY), right: Math.min(box.right, edge.right + view.scrollX), bottom: Math.min(box.bottom, edge.bottom + view.scrollY) }))
            .filter((box) => box.right - box.left > 2 && box.bottom - box.top > 2);
        }
        if (style.position === 'absolute' || style.position === 'fixed') free = true;
      }
      for (const { picture, colour } of layers) {
        if (picture) paper = null;
        else if (colour[3] > 0) paper = colour[3] >= 0.99 ? colour : paper === null ? null : over(colour, colour[3], paper);
      }
      const ink = colourOf(look.getPropertyValue('-webkit-text-fill-color') || look.color);
      const strength = ink[3] * solid;
      const [one, other] = paper === null ? [1, 0] : [light(over(ink, strength, paper)), light(paper)];
      const stands = strength >= 0.1 && (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05) >= 1.2;
      if (boxes.length > 0 && look.visibility === 'visible' && Number.parseFloat(look.fontSize) >= 4 && solid >= 0.1 && stands) seen.push(...words);
    }
    return seen;
  });
};

describe('what Recued reads and what Chrome shows', () => {
  it('are the same words, but for a few in a thousand of emails nobody sends', async () => {
    const emails = emailsFrom(7, 400);
    const browser = await chromium.launch();
    let shown: string[][];
    try {
      const page = await browser.newPage({ viewport: { width: 1024, height: 800 } });
      await page.route('**/*', (route) => route.abort());
      // The test's own transform names functions with a helper only its bundle has.
      await page.evaluate('globalThis.__name = (named) => named');
      shown = await page.evaluate(wordsSeen, emails);
    } finally {
      await browser.close();
    }
    const total = emails.join(' ').match(/\bw\d+/g)!.length;
    const readNotSeen: string[] = [];
    const seenNotRead: string[] = [];
    emails.forEach((email, at) => {
      const read = new Set(htmlShownText(email).match(/w\d+/g) ?? []);
      const seen = new Set(shown[at]);
      for (const word of read) if (!seen.has(word)) readNotSeen.push(word);
      for (const word of seen) if (!read.has(word)) seenNotRead.push(word);
    });
    // Neither side may be nearly empty, or they would agree on nothing.
    const seenInAll = shown.flat().length;
    expect(seenInAll).toBeGreaterThan(total * 0.2);
    expect(seenInAll).toBeLessThan(total * 0.8);
    expect(readNotSeen.length, `read and not seen: ${readNotSeen.join(' ')}`).toBeLessThanOrEqual(total * 0.0005);
    expect(seenNotRead.length, `seen and not read: ${seenNotRead.join(' ')}`).toBeLessThanOrEqual(total * 0.005);
  }, 60_000);
});
