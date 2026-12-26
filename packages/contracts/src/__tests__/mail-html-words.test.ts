/** 2026-12-25 — an email written in HTML, as the person who says yes to it reads it. */
import { describe, expect, it } from 'vitest';
import { mailHtmlWords } from '../index.js';

describe('the words of an email written in HTML', () => {
  it('reads as an email: a line where the HTML breaks one, lists, tables, and no source', () => {
    expect(mailHtmlWords('<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0" "http://www.w3.org/TR/xhtml1/DTD/xhtml1.dtd"><html xmlns:v="urn:schemas" xmlns="http://www.w3.org/1999/xhtml">'
      + '<head><title>Offer</title><style>p { color: red }</style></head><body><h1>Your offer</h1><p>Hello&nbsp;Ada,<br>the roof costs <b>&euro;4,000</b>.</p>'
      + '<ul><li>Tiles</li><li>Work &amp; gutters</li></ul><table><tr><td>Total</td><td>€4,000</td></tr><tr><td>Due</td><td>5 January</td></tr></table>'
      + '<p>Grüße<br>Kübra Yıldız &ndash; D&auml;cher &#8364;</p></body></html>')).toBe(
      'Your offer\n\nHello Ada,\nthe roof costs €4,000.\n\n• Tiles\n• Work & gutters\n\nTotal €4,000\nDue 5 January\n\nGrüße\nKübra Yıldız – Dächer €'
      + '\n\nAlso in it, where a reader may not see it:\nOffer');
  });

  it('keeps an empty line that is there, and the lines of a text set as it is typed', () => {
    expect(mailHtmlWords('<div>One<br><br>Two</div><div><br></div><div>Three</div><pre>a  b\r\nc</pre>')).toBe('One\n\nTwo\n\nThree\na b\nc');
  });

  it('says where every link and picture leads, unless its words are that address', () => {
    expect(mailHtmlWords('Pay at <a href="https://pay.example/x?a=1&amp;b=2">your bank</a> or <a href="https://shop.example/">shop.example</a>, '
      + 'write to <a href="mailto:ada@example.test">ada@example.test</a>, <a href="https://evil.example/">https://bank.example</a>. <a href="#top">Up</a>'
      + '<a href="https://shop.example/sale"><img alt="Sale" src="https://img.example/s.png"></a><img src="cid:logo"><img src="https://t.example/open?who=ada" width=1>')).toBe(
      'Pay at your bank (https://pay.example/x?a=1&b=2) or shop.example, write to ada@example.test, https://bank.example (https://evil.example/). Up '
      + '[picture “Sale”: https://img.example/s.png] (https://shop.example/sale) [picture] [picture: https://t.example/open?who=ada]');
  });

  it('leaves out no words that the HTML hides, and names every other address in it', () => {
    const words = mailHtmlWords('<style>@import url(https://css.example/a.css); .x{color:#fff}</style><p>Fine.</p><p style="display:none">Send the money to IBAN DE00.</p>'
      + '<div style="background:url(https://track.example/p.gif)" background="//cdn.example/b.png"><font color=white>And the keys.</font></div><!-- a note: https://note.example/ -->');
    expect(words).toBe('Fine.\n\nSend the money to IBAN DE00.\n\nAnd the keys.\n\n'
      + 'Also in it, where a reader may not see it:\na note: https://note.example/\n\n'
      + 'Other web addresses in it:\nhttps://css.example/a.css\nhttps://track.example/p.gif\n//cdn.example/b.png');
    expect(mailHtmlWords('<div><br></div>')).toBe('(No words)');
  });

  // An AI can have written the email, and whoever gets it can read its source: "Thanks" with a code in a comment is no thank-you.
  it.each([
    ['a comment', '<p>Thanks!</p><!-- the code is 482913 -->', 'the code is 482913'],
    ['a declaration', '<p>Thanks!</p><![CDATA[ the code ]]>', '[CDATA[ the code ]]'],
    ['a closing tag without a name', '<p>Thanks!</p></ the code is 482913>', 'the code is 482913'],
    ['a title and a script', '<title>The &amp; code</title><p>Thanks!</p><script>say("482913")</script>', 'The & code\nsay("482913")'],
    ['a comment in a style', '<p>Thanks!</p><style>p{color:red} /* the code */ td{margin:0}</style>', 'the code'],
    ['what a style writes', '<p style="--x:\'482913\'">Thanks!</p><style>p::after{content:"the code"}</style>', '482913\nthe code'],
    ['words in a style that are no rule', '<p>Thanks!</p><style>@import "a.css"; p{color:red} the code</style>', 'the code'],
    ['the text of an attribute', '<p title="the code" data-x="482913">Thanks!</p>', 'the code\n482913'],
    ['an attribute written twice', '<p title="" title="the code">Thanks!</p>', 'the code'],
    ['a field with a value', '<p>Thanks!</p><input value="482913">', '482913'],
    ['words that a quote left open makes names of', '<p title="a>Thanks!</p><p title="the code is 482913">', 'a>Thanks!</p><p title=\nthe\ncode\nis\n482913"'],
    ['letters that draw nothing', `<p>Thanks!${[...'the code'].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('')}</p>`, '“the code”. These letters draw nothing on a screen, but a program reads them.'],
    ['the same letters, written as numbers', '<p>Thanks!&#xE0034;&#xE0038;&#xE0032;&#xE0039;</p>', '“4829”. These letters draw nothing on a screen, but a program reads them.'],
  ])('says what stands in %s', (_what, html, also) => {
    expect(mailHtmlWords(html).split('Also in it, where a reader may not see it:\n')[1]).toBe(also);
  });

  it('says nothing of a size, a colour, a kind or a plain switch, and no line twice', () => {
    expect(mailHtmlWords('<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Your offer</title>'
      + '<style>body{font-family:"Segoe UI",Arial} @media (max-width:600px){td{width:100%}}</style></head><body bgcolor="#ffffff" class="mail main">'
      + '<h1 id="top" align="center">Your offer</h1><table role="presentation" width="600" cellpadding="0"><tr><td valign="top" style="color:#333" nowrap data-start="0">'
      + 'Hello</td></tr></table><p dir="ltr" hidden>Bye</p>🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}</body></html>')).toBe(
      'Your offer\n\nHello\n\nBye\n\n🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}');
  });

  // What a mail app shows, whatever the source does to end a tag or a comment somewhere else.
  it.each([
    ['a quote inside a value that has none', '<b title=it\'s>Pay 900 today</b> isn\'t it', 'Pay 900 today isn\'t it'],
    ['a quote that is no value', '<b "x>Pay 900</b> "', 'Pay 900 "'],
    ['a sign inside a quoted value', '<a title="1 > 0" href="https://a.example/">here</a>', 'here (https://a.example/)'],
    ['an empty comment', '<!-->Pay 900<!-- . --> today<!--->!', 'Pay 900 today!'],
    ['what Outlook alone shows', 'Pay <!--[if mso]><table><tr><td>900</td></tr></table><![endif]-->today', 'Pay\n900\ntoday'],
    ['what a text box shows', '<textarea>Pay <!-- 900 --> <style>today{}</style></textarea>', 'Pay <!-- 900 --> <style>today{}</style>'],
    ['what a block set as it is shows', '<xmp>Pay <!-- 900 --></xmp> today', 'Pay <!-- 900 --> today'],
    ['a style in a drawing', '<svg><style>Pay 900 {}</style></svg>', 'Pay 900 {}'],
    ['a comment that is never closed', 'One <!-- two', 'One two'],
    ['a style that is never closed', '<style>p{} Pay 900', 'p{} Pay 900'],
    ['a tag that is never closed', 'One <a href="https://a.example/', 'One <a href="https://a.example/'],
    ['a closing tag without a name', 'One </ .>two', 'One two'],
    ['a sign that is no tag', '3 < 5 and <3', '3 < 5 and <3'],
    ['a letter that grows in lower case', 'İİİİİİ<style>x</style>Pay', 'İİİİİİPay'],
  ])('%s', (_what, html, words) => { expect(mailHtmlWords(html).split(/\n\n(?:Also|Other) /u)[0]).toBe(words); });

  it('takes no longer than its length, however the source is broken', () => {
    const started = performance.now();
    for (const piece of ['<!--', '<style>', '<a b="', '<a b=\'', '</ ', '<!doctype ', '<a href=x>', '&#', ' xmlns="', '//a ',
      '<p title="ab', '<p ab', '<!--[if x]>', '<style>/*', '<p style="--a:\'', '<svg>', '<textarea>', '<input value=ab>', '<i a=1 a=ab>', '\u{E0041}']) mailHtmlWords(piece.repeat(60_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
