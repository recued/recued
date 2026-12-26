import { describe, expect, it } from 'vitest';
import type { QuoteSignoffReceipt } from '@recued/contracts';
import { signoffReceiptArticle, signoffReceiptHtml } from './quote-signoff-receipt.js';

const sample = (): QuoteSignoffReceipt => ({
  format: 'recued.customer-signoff-receipt', version: 1, captured_at: 1_700_000_000_000,
  selected_signoff_id: 'request-1', root_signoff_id: 'request-1', requests: [{
    signoff_id: 'request-1', parent_signoff_id: null, revision: 0, business_name: 'Studio', customer: 'Morgan',
    quote_label: 'Drawings', quote_reference: 'Q-1', quote_revision: 3, scope: 'Three drawings.',
    amount: '120.1234', net: '100.1234', vat_amount: '20.0000', currency: 'GBP',
    customer_preview: 'Quote Q-1 — Morgan\nRevision 3\n120.1234 GBP total\n\nThree drawings.',
    offer_text_source: 'saved', state: 'cancelled', prepared_at: 1_699_000_000_000, expires_at: 1_701_000_000_000,
    response: { decision: 'accepted', received_at: 1_699_001_000_000, recorded_at: 1_699_001_001_000 }, release: null,
  }],
});

describe('shareable sign-off receipt document', () => {
  it('shows the captured offer and separate reply/release facts with exact decimals', () => {
    const html = signoffReceiptHtml(sample());
    expect(html).toContain('<p>Cancelled · £120.1234 total</p>'); expect(html).toContain('<p>Net £100.1234 · VAT included £20.00</p>');
    // The offer keeps the words the customer answered, whatever they look like today.
    expect(html).toContain('Revision 3\n120.1234 GBP total\n');
    expect(html).toContain('Cancelled'); expect(html).toContain('Customer accepted');
    expect(html).toContain('Owner release not recorded');
    expect(html).not.toContain('paid'); expect(html).not.toContain('Task:');
  });

  /** What a person reads first; the exact values of the record come after it. */
  const first = (html: string) => html.split('Exact times and references')[0]!;
  const exact = (html: string) => html.split('Exact times and references')[1]!;

  it('tells times and the quote in words, without "revision 0", seconds or a code', () => {
    const receipt = sample(); receipt.requests[0]!.quote_revision = 0; receipt.requests[0]!.customer_preview = 'Three drawings.';
    const words = first(signoffReceiptHtml(receipt, 'Europe/London'));
    expect(words).toContain('<p>Quote Q-1</p>'); expect(words).toContain('<p>As of 14 November 2023 at 22:13 GMT.</p>');
    expect(words).toContain('<p>Prepared 3 November 2023 at 08:26 GMT · link expires 26 November 2023 at 12:00 GMT</p>');
    expect(words).toContain('Customer accepted · received 3 November 2023 at 08:43 GMT · processed 3 November 2023 at 08:43 GMT');
    expect(words).not.toMatch(/revision|UTC|\d:\d\d:\d\d|request-1/iu);
  });

  it('keeps every exact time, the revision and the reference at the end of the copy, where a print keeps them too', () => {
    const html = signoffReceiptHtml(sample(), 'Europe/London');
    for (const row of ['Prepared: 2023-11-03 08:26:40 UTC', 'Link expires: 2023-11-26 12:00:00 UTC', 'Reply received: 2023-11-03 08:43:20 UTC',
      'Reply processed: 2023-11-03 08:43:21 UTC', 'Quote revision: 3', 'Request reference: request-1', 'Receipt captured: 2023-11-14 22:13:20 UTC']) expect(exact(html)).toContain(`<p>${row}</p>`);
    expect(html).not.toContain('<details');
  });

  it('keeps the exact values folded on the page, for a request and for a delivery', () => {
    interface Node { tag: string; text: string; open?: boolean; attributes: Record<string, string>; children: Node[] }
    const createElement = (tag: string): Node => {
      const node = { tag, text: '', attributes: {} as Record<string, string>, children: [] as Node[],
        setAttribute(name: string, value: string) { node.attributes[name] = value; }, appendChild(child: Node) { node.children.push(child); } };
      Object.defineProperty(node, 'textContent', { set(value: string) { node.text = value; }, get: () => node.text });
      return node;
    };
    const rows = (node: Node): string[] => [node.text, ...node.children.flatMap(rows)].filter(Boolean);
    const draw = (entry: Parameters<typeof signoffReceiptArticle>[1]) =>
      signoffReceiptArticle({ createElement } as unknown as Document, entry, 'Europe/London', kind => kind === 'terms') as unknown as Node;
    const request = draw(sample().requests[0]!);
    const proof = request.children.find(child => 'data-signoff-receipt-proof' in child.attributes)!;
    expect(proof).toMatchObject({ tag: 'details', open: false }); expect(rows(proof)).toContain('Request reference: request-1');
    expect(request.children.find(child => 'data-signoff-receipt-terms' in child.attributes)).toMatchObject({ open: true });
    expect(request.children.filter(child => child.tag !== 'details').flatMap(rows).join('\n')).not.toMatch(/request-1|UTC|revision/iu);
    const delivery = draw({ completion_id: 'delivery-1', business_name: 'Studio', customer: 'Morgan', created_at: 1_699_000_000_000, expires_at: 1_701_000_000_000,
      customer_preview: 'All three drawings.', state: 'waiting', owner_action: null, response: { decision: 'accepted', received_at: 1_699_001_000_000, recorded_at: null },
      deliverables: [{ filename: 'plan.pdf', version_saved_at: 1_699_000_500_000, content_hash: 'c0ffee' }] } as unknown as Parameters<typeof draw>[0]);
    const closed = delivery.children.find(child => child.tag === 'details')!;
    expect(rows(closed)).toEqual(expect.arrayContaining(['Completion reference: delivery-1', 'plan.pdf: version saved 2023-11-03 08:35:00 UTC, SHA-256 c0ffee']));
    expect(delivery.children.filter(child => child.tag !== 'details').flatMap(rows)).toContain('Deliverable offered · plan.pdf · version saved 3 November 2023 at 08:35 GMT');
    expect(delivery.children.filter(child => child.tag !== 'details').flatMap(rows).join('\n')).not.toMatch(/delivery-1|SHA-256|UTC/u);
  });

  it.each(['<img src=x onerror=alert(1)>', '</pre><script>window.top.location="https://evil.test"</script>',
    '<iframe src="https://evil.test"></iframe>', 'A & B "quotes" \'apostrophes\''])('escapes hostile saved text: %s', payload => {
    const receipt = sample();
    const entry = receipt.requests[0]!;
    entry.customer = payload; entry.business_name = payload; entry.quote_reference = payload;
    entry.customer_preview = payload;
    const html = signoffReceiptHtml(receipt);
    expect(html).not.toContain(payload);
    expect(html).not.toMatch(/<(?:script|img|iframe)\b/);
    expect(html).toContain("default-src 'none'"); expect(html).toContain("base-uri 'none'");
  });

  it('projects only printable fields even when the RPC object carries extra private keys', () => {
    const receipt = sample();
    Object.assign(receipt, { share_url: 'PRIVATE bearer', visitor_email: 'PRIVATE email' });
    Object.assign(receipt.requests[0]!, { note: 'PRIVATE quote notes', plan_json: 'PRIVATE plan' });
    expect(signoffReceiptHtml(receipt)).not.toContain('PRIVATE');
  });

  it.each(['not_recorded', 'unavailable', 'declined'] as const)('does not turn %s into an acceptance', decision => {
    const receipt = sample(); receipt.requests[0]!.response.decision = decision;
    const html = signoffReceiptHtml(receipt); expect(html).not.toContain('Customer accepted');
    expect(html).toContain(decision === 'declined' ? 'Customer declined' : decision === 'unavailable' ? 'Customer reply unavailable' : 'No customer reply recorded');
  });

  it('prints each ancestral owner release separately', () => {
    const receipt = sample(); const original = receipt.requests[0]!;
    original.state = 'released';
    original.release = { recorded_at: receipt.captured_at, invoice_ref: 'INV-101', issued_on: '2023-11-01', due_on: '2023-12-01' };
    receipt.requests.push({ ...original, signoff_id: 'request-2', parent_signoff_id: original.signoff_id,
      revision: 1, amount: '25.0000', customer_preview: 'Added work', release: { ...original.release, invoice_ref: 'INV-102' } });
    receipt.selected_signoff_id = 'request-2';
    const html = signoffReceiptHtml(receipt);
    expect(html).toContain('Original offer'); expect(html).toContain('Added work 1');
    expect(html).toContain('Owner released work and invoice INV-101'); expect(html).toContain('Invoice dated 1 November 2023 · due 1 December 2023');
    expect(html).toContain('Owner released work and invoice INV-102');
    receipt.requests[1]!.release!.amount = '10.0000';
    expect(signoffReceiptHtml(receipt)).toContain('Owner released work and deposit invoice INV-102 for £10.00 · ');
  });

  it('escapes a malformed revision instead of inserting active document markup', () => {
    const receipt = sample(); const payload = '<style>body{display:none}</style>';
    Object.assign(receipt.requests[0]!, { revision: payload });
    const html = signoffReceiptHtml(receipt);
    expect(html).not.toContain(payload); expect(html).toContain('&lt;style&gt;body{display:none}&lt;/style&gt;');
  });

  it('falls back to the quote label for an empty reference', () => {
    const receipt = sample(); receipt.requests[0]!.quote_reference = '';
    expect(signoffReceiptHtml(receipt)).toContain('Quote Drawings');
  });

  it('marks reconstructed older offer text on the offline copy', () => {
    const receipt = sample(); receipt.requests[0]!.offer_text_source = 'reconstructed';
    expect(signoffReceiptHtml(receipt)).toContain('Offered terms (rebuilt from saved terms)');
  });

  it.each(['accepted', 'rejected'] as const)('does not infer a customer decision from the %s status', state => {
    const receipt = sample(); const entry = receipt.requests[0]!;
    entry.state = state; entry.response.decision = 'unavailable';
    const html = signoffReceiptHtml(receipt);
    expect(html).toContain('Reply processed'); expect(html).toContain('Customer reply unavailable');
    expect(html).not.toContain('Customer accepted'); expect(html).not.toContain('Customer declined');
  });

  it('does not describe a received, pending reply as waiting for the customer', () => {
    const receipt = sample(); const entry = receipt.requests[0]!;
    entry.state = 'waiting'; entry.response.recorded_at = null;
    const html = signoffReceiptHtml(receipt);
    expect(html).toContain('Customer accepted'); expect(html).not.toContain('Waiting for customer');
    expect(html).toContain('Owner release not recorded');
  });
});
