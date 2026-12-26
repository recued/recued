import { describe, it, expect } from 'vitest';
import { renderSummaryBlock } from '../summary.js';

describe('renderSummaryBlock', () => {
  it('renders rows for each field', () => {
    const html = renderSummaryBlock({
      fields: [
        { label: 'Deal', value: 'Acme' },
        { label: 'Amount', value: 50_000 },
      ],
    });
    expect(html).toContain('summary-block');
    expect(html).toContain('Deal');
    expect(html).toContain('Amount');
    expect(html).toContain('Acme');
  });

  it('escapes user-supplied label and value (XSS)', () => {
    const html = renderSummaryBlock({
      fields: [{ label: '<img onerror=alert(1)>', value: '<script>' }],
    });
    expect(html).not.toContain('<img onerror');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img onerror');
    expect(html).toContain('&lt;script&gt;');
  });

  it('applies threshold classes for numeric values', () => {
    const html = renderSummaryBlock({
      fields: [
        {
          label: 'Risk',
          value: 95,
          threshold: { warn: 60, critical: 80 },
        },
      ],
    });
    expect(html).toContain('value-critical');
  });

  it('writes a value the way its field asks, and still measures the number itself', () => {
    const html = renderSummaryBlock({ fields: [{ label: 'Open', value: 48_500, format: 'currency', threshold: { warn: 10_000, critical: 40_000 } }] });
    expect(html).toContain('$48,500.00');
    expect(html).toContain('value-critical');
    expect(renderSummaryBlock({ fields: [{ label: 'Open', value: 48_500, format: 'currency', currency: 'EUR' }] })).toContain('€48,500.00');
  });

  it('⛔ no label stands alone: a value with nothing in it is a dash, and 0 and no are values', () => {
    const shown = (value: unknown, format?: string) => renderSummaryBlock({ fields: [{ label: 'Status', value, format }] })
      .match(/<dd class="">([^<]*)<\/dd>/u)?.[1];
    expect(['', '  ', null, undefined, {}].map((value) => shown(value))).toEqual(['—', '—', '—', '—', '—']);
    expect([shown('', 'date'), shown(0), shown(false), shown([])]).toEqual(['—', '0', 'no', 'None']);
  });

  it('renders empty + malformed input as safe placeholder rows', () => {
    expect(renderSummaryBlock({ fields: [] })).toContain('Nothing here yet.');
    expect(renderSummaryBlock(null)).toContain('block-error');
    expect(renderSummaryBlock('bad')).toContain('block-error');
  });
});
