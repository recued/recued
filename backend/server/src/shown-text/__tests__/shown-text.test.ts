/** D-421 — an email's text is what the email shows the person who opens it.
 *
 *  One table for what is hidden, one for what is shown, each as an email writes
 *  it. `shown-text-browser.test.ts` asks a real Chrome about 400 more. */

import { describe, expect, it } from 'vitest';

import { emailShownText, htmlShownText, withoutUnseenCharacters } from '../shown-text.js';

const HIDDEN: ReadonlyArray<readonly [string, string]> = [
  ['display: none', '<div style="display:none">HID</div>'],
  ['… in capitals, with spaces, !important', '<div style="DISPLAY : NONE !important;">HID</div>'],
  ['… written with an escape', '<div style="d\\69splay:none">HID</div>'],
  ['… with a comment inside', '<div style="display:/*x*/none">HID</div>'],
  ['… before a value no browser takes', '<div style="display:none;display:nonsense">HID</div>'],
  ['visibility', '<div style="visibility:hidden">HID<b>HID</b></div>'],
  ['size 0', '<span style="font-size:0">HID</span>'],
  ['size 1', '<span style="font-size:1px">HID</span>'],
  ['twice nothing', '<div style="font-size:0"><span style="font-size:2em">HID</span></div>'],
  ['size 0 before a size without its unit', '<div style="font-size:0;font-size:14">HID</div>'],
  ['a font of size 0', '<div style="font:0/0 a">HID</div>'],
  ['size 0 before a font no browser takes', '<div style="font-size:0;font:14px">HID</div>'],
  ['see-through', '<div style="opacity:0"><p style="opacity:1">HID</p></div>'],
  ['nearly see-through, twice', '<div style="opacity:.3"><div style="opacity:.2">HID</div></div>'],
  ['white on white', '<div style="color:#fff">HID</div>'],
  ['… by a font tag', '<font color="white">HID</font>'],
  ['… nearly', '<font color="#FFFFFE">HID</font>'],
  ['… as rgb', '<div style="color:rgb(255,255,255)">HID</div>'],
  ['… as hsl', '<div style="color:hsl(0,0%,100%)">HID</div>'],
  ['a colour that is none', '<div style="color:rgba(0,0,0,0)">HID</div>'],
  ['transparent', '<div style="color:transparent">HID</div>'],
  ['dark on the same dark', '<table bgcolor="#222222"><tr><td><span style="color:#222">HID</span></td></tr></table>'],
  ['letters filled with nothing', '<div style="-webkit-text-fill-color:transparent">HID</div>'],
  ['a box without height', '<div style="max-height:0;overflow:hidden">HID</div>'],
  ['a box of one pixel', '<div style="height:1px;width:1px;overflow:hidden">HID</div>'],
  ['a box without width in one that cuts', '<b style="display:inline-block;overflow:hidden"><i style="display:block;width:0">HID</i></b>'],
  ['a cell made a box', '<table><td style="display:block;height:0;overflow:hidden">HID</td></table>'],
  ['a line without height', '<div style="line-height:0;overflow:hidden">HID</div>'],
  ['left of the page', '<div style="position:absolute;left:-9999px">HID</div>'],
  ['… by its margin', '<div style="margin-left:-9999px">HID</div>'],
  ['… by the margin of what stands before it', '<p><i style="margin-left:-9999px"></i>HID</p>'],
  ['… by its first line', '<div style="text-indent:-9999px">HID</div>'],
  ['cut to nothing', '<div style="position:absolute;clip:rect(0,0,0,0)">HID</div>'],
  ['… another way', '<div style="clip-path:inset(50%)">HID</div>'],
  ['shrunk to nothing', '<div style="transform:scale(0)">HID</div>'],
  ['the attribute', '<div hidden>HID</div>'],
  ['a class', '<style>.x{display:none}</style><div class="a x b">HID</div>'],
  ['a stronger rule than its own style', '<style>table .x > b{display:none!important}</style><table><tr><td class=x><b style="display:block">HID</b></td></tr></table>'],
  ['a rule for screens', '<style>@media screen{.x{display:none}}</style><i class=x>HID</i>'],
  ['a rule for wide screens', '<style>@media only screen and (min-width:300px){.x{display:none}}</style><i class=x>HID</i>'],
  ['a rule Recued cannot decide', '<style>div:has(i){display:none}</style><div><i>HID</i></div>'],
  ['a place in a row', '<style>style + div:nth-child(3n){display:none}</style><div>HID</div>'],
  ['an attribute', '<style>[data-q="1"]{display:none}</style><div data-q=1>HID</div>'],
  ['an id', '<style>#q{display:none}</style><div id=q>HID</div>'],
  ['a rule further down', '<div class=z>HID</div><style>.z{display:none}</style>'],
  ['a rule for programs that know it', '<style>@supports (display:block){.x{display:none}}</style><i class=x>HID</i>'],
  ['a tag left open', '<div><font style="display:none">HID</div><div>HID</font></div>'],
  ['a tag closed in the wrong place', '<span style="display:none"><div>HID</span>HID</div></span>'],
  ['a tag inside an attribute', '<a x=a"><span style=display:none y=1>HID</span></a>'],
  ['a script', '<script>HID<!--<script></script>HID--></script>'],
  ['words for programs without scripts', '<noscript>HID</noscript>'],
  ['a field', '<textarea>HID</textarea>'],
  ['the title', '<title>HID</title>'],
  ['a template', '<template>HID</template>'],
  ['a comment', '<!-- HID -->'],
  ['words for Outlook only', '<!--[if mso]>HID<![endif]-->'],
  ['a drawing', '<svg><text>HID</text></svg>'],
  ['what a picture is said to show', '<img alt="HID" src=x>'],
  ['what nobody opened', '<details><summary>Also seen here</summary>HID</details>'],
  ['letters that draw nothing', '\u{E0048}\u{E0049}\u{E0044}'],
];

const SHOWN: ReadonlyArray<readonly [string, string, string]> = [
  // ── Styles that hide nothing
  ['a size given further in', '<div style="font-size:0px"><div style="font-size:13px">VIS</div></div>', 'VIS'],
  ['a button', '<table><tr><td bgcolor="#007bff"><a href="https://a.example/x" style="color:#ffffff">Track</a></td></tr></table>', 'Track <https://a.example/x>'],
  ['white on a picture', '<div style="background-image:url(a.png);color:#fff">VIS</div>', 'VIS'],
  ['white on a gradient', '<div style="background:linear-gradient(#000,#111)"><p style="color:white">VIS</p></div>', 'VIS'],
  ['white on dark, by classes', '<style>.h{background:#111}.h p{color:#fff}</style><div class=h><p>VIS</p></div>', 'VIS'],
  ['grey', '<div style="color:#bbb">VIS</div>', 'VIS'],
  ['a button Outlook draws itself', '<a href="https://a.example" style="mso-hide:all">VIS</a>', 'VIS <https://a.example>'],
  ['the words for a wide screen, not the phone\'s', '<style>.m{display:none}@media(max-width:600px){.m{display:block!important}.d{display:none}}</style><div class=d>VIS</div><div class=m>PHONE</div>', 'VIS'],
  ['a rule for the dark', '<style>@media (prefers-color-scheme:dark){.x{display:none}}</style><b class=x>VIS</b>', 'VIS'],
  ['a rule for paper', '<style media=print>b{display:none}</style><b>VIS</b>', 'VIS'],
  ['a rule for Gmail', '<style>u + .body b{display:none}</style><div class=body><b>VIS</b></div>', 'VIS'],
  ['a rule for the mouse', '<style>b:hover{display:none}</style><b>VIS</b>', 'VIS'],
  ['a rule after a bracket too many', '<style>a{color:red}} .x{display:none}</style><b class=x>VIS</b>', 'VIS'],
  ['visible inside hidden', '<div style="visibility:hidden">HID<b style="visibility:visible">VIS</b></div>', 'VIS'],
  ['a cell, which grows with its words', '<table><tr><td style="height:0;overflow:hidden">VIS</td></tr></table>', 'VIS'],
  ['a word, which has no box', '<b style="height:0;overflow:hidden;transform:scale(0)">VIS</b>', 'VIS'],
  ['a font sets the height of its lines too', '<div style="line-height:0;font:14px Arial;overflow:hidden">VIS</div>', 'VIS'],
  ['the line after the first', '<div style="text-indent:-9999px">HID<br>VIS</div>', 'VIS'],
  ['a link in white text', '<font color="#fff"><a href="https://a.example/1">VIS</a></font>', 'VIS <https://a.example/1>'],
  ['a tag that ended by itself', '<p style="display:none">HID<div>VIS</div>', 'VIS'],
  ['words for everything but Outlook', '<!--[if !mso]><!-->VIS<!--<![endif]-->', 'VIS'],
  ['what somebody opened', '<details open><summary>More</summary>VIS</details>', 'More\nVIS'],
  // ── How it reads
  ['a table', '<table><tr><td>Total</td><td>  $45.00 </td></tr><tr><td><p>VAT</p></td><td><p>$3.00</p></td></tr></table>', 'Total\t$45.00\nVAT\t$3.00'],
  ['small cents', '<b>$45<sup>00</sup></b>', '$45 00'],
  ['lists', '<ul><li>One<li>Two<ul><li>In</ul><li>Three</ul><ol start=3><li>A<li>B</ol>', '- One\n- Two\n  - In\n- Three\n\n3. A\n4. B'],
  ['a list with an empty item', '<ul><li></ul><p>VIS</p>', 'VIS'],
  ['an unseen block still ends the line', 'Hello<div style="opacity:0">HID</div>World', 'Hello\nWorld'],
  ['one that is not there does not', 'Hello<div style="display:none">HID</div> World', 'Hello World'],
  ['spaces a sender wrote as they are', '<pre>a  b\n  c</pre><div style="white-space:pre-wrap">x\n\ny</div>', 'a  b\n  c\n\nx\n\ny'],
  ['signs', 'Caf&eacute; &pound;5 &euro;3 M&uuml;ller&nbsp;&nbsp;GmbH 3 &lt; 5', 'Café £5 €3 Müller GmbH 3 < 5'],
  ['a face drawn as a picture', 'Hi <img alt="😊" src=x> <img alt="4500" src=x>there', 'Hi 😊 there'],
  ['where links go', '<a href="https://www.a.example/">a.example</a> <a href="https://evil.example/">https://bank.example</a> <a href="javascript:x()">no</a> <a href="tel:1">1</a>',
    'a.example https://bank.example <https://evil.example/> no 1'],
  ['joiners between letters', 'می\u200Cخواهم 👩\u200D💻 a\u200B\u200C \u200Cb', 'می\u200Cخواهم 👩\u200D💻 a b'],
  ['a flag', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
  // The words the readers of a reply stop at (`emailReplyText`, @recued/notification).
  ['a reply in Gmail', '<div dir="ltr">Yes, Tuesday works.<div><br></div><div>Eve</div></div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Dec 21, 2026 at 3:14 PM Sam &lt;<a href="mailto:sam@example.com">sam@example.com</a>&gt; wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex"><div dir="ltr">Does Tuesday work?<br><br>Sam</div></blockquote></div>',
    'Yes, Tuesday works.\n\nEve\n\nOn Mon, Dec 21, 2026 at 3:14 PM Sam <sam@example.com> wrote:\n> Does Tuesday work?\n>\n> Sam'],
  ['a reply in Outlook', '<html><head><style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style></head><body dir="ltr"><div class="elementToProof" style="font-family: Aptos; font-size: 12pt; color: rgb(0, 0, 0);">Approve</div><hr style="display:inline-block;width:98%" tabindex="-1"><div id="divRplyFwdMsg" dir="ltr"><font face="Calibri" color="#000000" style="font-size:11pt"><b>From:</b> Recued<br><b>Sent:</b> Monday</font><div>&nbsp;</div></div><p>One</p><p>Two</p></body></html>',
    `Approve\n${'_'.repeat(32)}\nFrom: Recued\nSent: Monday\n\nOne\nTwo`],
];

describe('what an HTML email shows, as text', () => {
  it.each(HIDDEN)('leaves out what it hides: %s', (_name, hidden) => {
    const text = htmlShownText(`<p>Seen</p>${hidden}<p>Also seen</p>`);
    expect(text).not.toMatch(/HID|\u{E0048}/u);
    expect(text).toMatch(/^Seen\b[^]*\bAlso seen$/);
  });

  it.each(SHOWN)('keeps what it shows: %s', (_name, html, text) => {
    expect(htmlShownText(html)).toBe(text);
  });
});

describe('which version of an email is read', () => {
  it('reads the HTML, never the plain text beside it', () => {
    expect(emailShownText({ text: 'Pay £4,200 by Friday.', html: '<p>Nothing to do.</p>' })).toBe('Nothing to do.');
  });

  it('reads no words where the HTML shows none', () => {
    expect(emailShownText({ text: 'Pay £4,200 by Friday.', html: '<img src="https://a.example/x.png" alt="Offer">' })).toBe('');
  });

  it('reads the plain text of an email without HTML, without characters that show nothing', () => {
    expect(emailShownText({ text: 'Pay\u{E0070}\u{E0061}\u{E0079} now\u200B\n  or later', html: false })).toBe('Pay now\n  or later');
    expect(emailShownText({ text: 'x', html: '' })).toBe('x');
    expect(emailShownText({})).toBe('');
  });

  it('keeps every other character of a plain text', () => {
    const text = 'Zażółć 你好 👩‍👩‍👧 ❤️ नमस्ते\t|\r\n--\r\nSam';
    expect(withoutUnseenCharacters(text)).toBe(text);
  });
});

describe('an email built to keep Recued busy', () => {
  const many = (piece: string, times: number): string => piece.repeat(times);

  /** Each once took between five seconds and an afternoon, in the parser or in a plain pattern. */
  it.each<readonly [string, string]>([
    ['tags opened and never closed', many('<span>', 33_000) + many('<div>', 40_000)],
    ['a link around everything, closed in the wrong place', `<a><div>${many('<br>', 100_000)}</a>`],
    ['ends that open nothing', many('<span>', 33_000) + many('</foo>', 66_000)],
    ['a tag of attributes', `<div ${Array.from({ length: 50_000 }, (_, index) => `a${index}`).join(' ')}>x</div>`],
    ['rules compared with every tag', `<style>${many('.a .a .a .a .b{display:none}', 3_000)}</style>${many('<div class=a>', 400)}${many('<i class="a b">x</i>', 2_000)}`],
    ['comments never closed', `<style>${many('/*', 200_000)}</style>x`],
    ['brackets never closed', `<p style="width:${many('calc(', 80_000)}">x</p>`],
    ['tables in tables', many('<table><tr><td>words words words ', 5_000)],
    ['spaces', `<p>a${many(' ', 400_000)}b</p>`],
    ['half tags', many('<', 500_000)],
  ])('is read or given up within seconds: %s', (_name, html) => {
    const started = performance.now();
    expect(typeof htmlShownText(html)).toBe('string');
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('reads nothing from one it gives up on, rather than a part of it', () => {
    expect(htmlShownText(`<p>Seen</p>${many('<i></i>', 420_000)}`)).toBe('');
    expect(htmlShownText(`<p>Seen</p>${many('x ', 2_100_000)}`)).toBe('');
  });

  it('does not count the pictures inside an email as words', () => {
    expect(htmlShownText(`<p>Seen</p><img src="data:image/png;base64,${many('QUJD', 1_500_000)}"><p>Also seen</p>`)).toBe('Seen\n\nAlso seen');
  });
});
