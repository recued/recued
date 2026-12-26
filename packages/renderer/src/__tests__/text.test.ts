import { describe, it, expect } from 'vitest';
import { renderTextBlock } from '../text.js';

describe('renderTextBlock', () => {
  it('renders a plain string', () => {
    expect(renderTextBlock('hello world')).toContain('hello world');
  });

  it('writes a list or a record in words, whole', () => {
    expect(renderTextBlock({ due_on: '2027-01-05', paid: false })).toContain('<p>Due on: 2027-01-05\nPaid: no</p>');
    expect(renderTextBlock([1, 2])).toContain('<p>1, 2</p>');
    const model = { name: 'Large', a: 1, b: 2, c: 3, d: 4, e: '<b>' };
    expect(renderTextBlock([model])).toContain('<p>Large (A: 1, B: 2, C: 3, D: 4, E: &lt;b&gt;)</p>');
  });

  it('escapes user-supplied text (XSS)', () => {
    const html = renderTextBlock('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders null / undefined as an empty placeholder', () => {
    expect(renderTextBlock(null)).toContain('Nothing here yet.');
  });
});
