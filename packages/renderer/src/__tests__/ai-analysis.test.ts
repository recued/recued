import { describe, it, expect } from 'vitest';
import { renderAiAnalysisBlock } from '../ai-analysis.js';
import { renderWebLink } from '../web-link.js';

describe('renderAiAnalysisBlock', () => {
  it('picks contracted AI fields when present', () => {
    const html = renderAiAnalysisBlock({
      summary: 'Deal at risk',
      category: 'high',
      score: 87,
      confidence: 0.92,
      reasoning: 'No activity in 14 days',
      key_points: ['no response', 'missed call'],
    });
    expect(html).toContain('Deal at risk');
    expect(html).toContain('Category');
    expect(html).toContain('high');
    expect(html).toContain('Score');
    expect(html).toContain('Confidence');
    expect(html).toContain('92%');
    expect(html).toContain('no response');
  });

  it('renders plain strings as a single paragraph', () => {
    expect(renderAiAnalysisBlock('hello')).toContain('<p class="ai-text">hello');
  });

  it('escapes user-supplied strings (XSS)', () => {
    const html = renderAiAnalysisBlock({
      summary: '<img onerror=alert(1)>',
      reasoning: '<script>x</script>',
    });
    expect(html).not.toContain('<img onerror');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img onerror');
  });

  it('writes any other answer whole, a line for each field', () => {
    expect(renderAiAnalysisBlock({ differences: [{ clause: 'Term', a: '12 months', b: '24 months' }], recommendation: 'Ask why <now>.' }))
      .toContain('<p class="ai-text">Differences: Clause: Term, A: 12 months, B: 24 months\nRecommendation: Ask why &lt;now&gt;.</p>');
  });

  it('writes a draft, `{ content }`, as its text', () => {
    expect(renderAiAnalysisBlock({ content: 'Hi Ana,\n\nThank you.' })).toContain('<p class="ai-text">Hi Ana,\n\nThank you.</p>');
  });

  it('renders null / undefined as an empty placeholder', () => {
    expect(renderAiAnalysisBlock(null)).toContain('Nothing here yet.');
    expect(renderAiAnalysisBlock(undefined)).toContain('Nothing here yet.');
  });
});

describe('Markdown in AI answers', () => {
  it('keeps headings below the section and the sublist inside its numbered item', () => {
    const body = '# Plan\n\n## Work\n\n1. Ask **Ana**\n   - _Today_\n   - Tomorrow\n2. Send the quote';
    const html = renderAiAnalysisBlock(body, 'Sales').replace(/>\s+</gu, '><');
    expect(html).toContain('<h4 class="block-label">Sales</h4>');
    expect(html).toContain('<h5>Plan</h5><h6>Work</h6>');
    expect(html).toContain('<ol><li>Ask <strong>Ana</strong><ul><li><em>Today</em></li><li>Tomorrow</li></ul></li><li>Send the quote</li></ol>');
    expect(renderAiAnalysisBlock(body)).toContain('<h4>Plan</h4>');
  });

  it('separates paragraphs, lines, a quote, a rule and a table with formatted cells', () => {
    const html = renderAiAnalysisBlock({ summary: 'First\nSecond\n\nNext\n\n> A quote\n\n---',
      reasoning: '| Customer | Total |\n| --- | ---: |\n| **Acme** | 42 |' }).replace(/>\s+</gu, '><');
    expect(html).toContain('<p>First<br>Second</p><p>Next</p><blockquote><p>A quote</p></blockquote><hr>');
    expect(html).toContain('<table><thead><tr><th>Customer</th>');
    expect(html).toMatch(/<tbody><tr><td><strong>Acme<\/strong><\/td><td[^>]*>42<\/td><\/tr><\/tbody><\/table>/);
  });

  it('keeps code literal even when it looks like markup or a link', () => {
    const html = renderAiAnalysisBlock('Try `**cost**`\n\n```html\n<img src=x>\n[click](https://example.com/)\n```');
    expect(html).toContain('<code>**cost**</code>');
    expect(html).toMatch(/<pre><code[^>]*>&lt;img src=x&gt;\n\[click\]\(https:\/\/example\.com\/\)/);
    expect(html).not.toMatch(/<img|<a |<strong>/);
  });

  it('links only a visible web address and leaves images, bare addresses and app routes inert', () => {
    const address = 'https://docs.example.com/offer?a=1&b=2';
    const html = renderAiAnalysisBlock({ key_points: [
      `See [the **offer**](${address}) and https://example.com/bare`,
      '![Monthly *totals*](https://example.com/chart) [inbox](#data/mail)',
      '[bank](https://other@example.com/pay) <img src="x"> [local](http://example.com)',
    ] });
    expect(html.match(/<a /gu)).toHaveLength(1);
    expect(html).toContain(`the <strong>offer</strong> (${renderWebLink(address)})`);
    expect(html).toContain('https://example.com/bare');
    expect(html).toContain('Monthly totals inbox (#data/mail)');
    expect(html).toContain('bank (https://other@example.com/pay)');
    expect(html).toContain('local (http://example.com)');
    expect(html).not.toMatch(/<img|example\.com\/chart/);
  });

  it('preserves ordinary numbers and names in the same answer as formatting', () => {
    const html = renderAiAnalysisBlock('**Notes**\n\n5. July is too late\n\n#42 costs $5 ** 2. Use order_line_items and 2 * 3 * 4.');
    expect(html).toContain('<strong>Notes</strong>');
    expect(html).toContain('5. July is too late');
    expect(html).toContain('#42 costs $5 ** 2. Use order_line_items and 2 * 3 * 4.');
  });

  it('keeps an ID line and the tildes around an approximate price in a formatted answer', () => {
    const html = renderAiAnalysisBlock('**Quote**\n\n[ID]: 4\n\nBudget ~$125~ or ~~$150~~ with delivery.');
    expect(html).toContain('<strong>Quote</strong>');
    expect(html).toContain('[ID]: 4');
    expect(html).toContain('Budget ~$125~ or ~~$150~~ with delivery.');
  });

  it('leaves drafts, other fields and non-text points alone', () => {
    const words = '**Hello** [Ana](https://example.com/)';
    for (const answer of [{ content: words }, { category: words, sentiment: words }, { key_points: [{ title: words }] }, { follow_up: words }]) {
      const html = renderAiAnalysisBlock(answer);
      expect(html).toContain(words);
      expect(html).not.toMatch(/<strong>|<a /);
    }
  });

  it('formats each part of a weekly report and the last row of a long table', () => {
    const table = (rows: number) => [
      '| Order | Customer | Status | Next step |',
      '| ---: | --- | --- | --- |',
      ...Array.from({ length: rows }, (_, i) =>
        '| ' + (i + 1) + ' | **Alder Furniture** | Awaiting payment | Call the accounts team on Friday morning |'),
    ].join('\n');
    const weekly = Array.from({ length: 8 }, (_, i) => [
      '## Branch ' + (i + 1), 'These orders still need attention before the end of the week.',
      table(10), '- Call the buyer\n- Confirm the amount\n- Update the ledger',
    ].join('\n\n')).join('\n\n');
    const html = renderAiAnalysisBlock({ summary: weekly });
    expect(html.match(/<table>/gu)).toHaveLength(8);
    expect(html).toContain('<h5>Branch 8</h5>');
    expect(html).toContain('<li>Update the ledger</li>');
    expect(renderAiAnalysisBlock(table(300))).toMatch(/<td[^>]*>300<\/td>\s*<td><strong>Alder Furniture<\/strong>/u);
  });

  it('formats hundreds of headings with their own paragraphs', () => {
    const report = Array.from({ length: 400 }, (_, i) =>
      '## Order ' + (i + 1) + '\n\n' + 'The supplier confirmed the date. '.repeat(14)).join('\n\n');
    expect(renderAiAnalysisBlock(report)).toContain('<h5>Order 400</h5>');
  });

  it('keeps deeply nested lists complete as text even with blank lines between items', () => {
    const nested = Array.from({ length: 440 }, (_, i) => '  '.repeat(i) + '- Item ' + i).join('\n\n');
    const start = performance.now();
    const html = renderAiAnalysisBlock(nested);
    expect(performance.now() - start).toBeLessThan(500);
    expect(html).toContain(nested);
  });

  it('keeps long prose formatted and a stream of unfinished marks complete and literal', () => {
    const long = 'Ordinary words. '.repeat(12_400);
    const html = renderAiAnalysisBlock('# Brief\n\n' + long + '**Done**');
    expect(html).toContain('<h4>Brief</h4>');
    expect(html).toContain('<strong>Done</strong>');
    // The same unfinished stream can arrive as one paragraph or many short ones.
    for (const unfinished of ['**a '.repeat(50_000), ('**a '.repeat(250) + '\n\n').repeat(190)]) {
      expect(renderAiAnalysisBlock(unfinished)).toContain(unfinished);
    }
  });
});
