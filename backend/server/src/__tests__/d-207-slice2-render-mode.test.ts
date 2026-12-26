/** D-207 slice 2b — `render` mode: a paired recipe's output becomes the page.
 *
 *  The substrate was already threaded end to end and ONE hop threw it away: the
 *  runner has always returned the run's output verbatim (`ReceptionRunOutcome
 *  .completed.output`, built for exactly this), and the adapter mapped it to a
 *  bare `{ kind: 'completed' }`. This is the hop, plus the visitor-facing
 *  boundary it feeds.
 *
 *  What is under test:
 *
 *   1. The blocks actually reach the visitor's page.
 *   2. They render with the PUBLIC context — the owner's chrome is not on a
 *      stranger's page, and a control the page's CSP cannot run is not either.
 *   3. The `link_button` href fence holds over RUN OUTPUT, not just over the
 *      authored reception-page config it was built for. This is the new attack
 *      surface: an authored button was typed by the owner; a run-produced one
 *      comes from whatever the recipe computed, which on a public form is
 *      reachable from what a stranger submitted.
 *   4. An UNPAIRED form — the D-149 default, and every form that exists today —
 *      is byte-for-byte unchanged. */

import { describe, it, expect, vi } from 'vitest';

import { composeReceptionRecipeRunnerAdapter } from '../reception-recipe-runner-adapter.js';
import type { ReceptionRecipeRunner } from '../reception-recipe-runner.js';
import { sealFormSubmissionField } from '../ports/reception/form-pii.js';
import { renderIntakeFormSuccessHtml } from '../ports/reception/handlers/intake-form-render.js';
import { renderReceptionOutputBlocks } from '../ports/reception/handlers/reception-page-render.js';
import type { FormSubmissionStore } from '../storage/reception-form-store.js';
import type { IntakeFormConfig } from '@recued/contracts';

const PII_KEY = new Uint8Array(32).fill(0x6e);
const ENDPOINT_ID = 'ep_intake_1';

const formConfig = () => ({ display_name: 'Acme' } as unknown as IntakeFormConfig);

const adapterHarness = async (outcome: Awaited<ReturnType<ReceptionRecipeRunner['run']>>) => {
  const sealed = await sealFormSubmissionField({
    key: PII_KEY,
    endpoint_id: ENDPOINT_ID,
    submission_id: 'sub_1',
    field: 'submission_blob',
    plaintext: JSON.stringify({ fields: { company: 'Acme' } }),
  });
  const run = vi.fn(async () => outcome);
  const adapter = composeReceptionRecipeRunnerAdapter({
    runner: { run } as unknown as ReceptionRecipeRunner,
    submissionStore: {
      findById: () => ({
        submission_id: 'sub_1',
        endpoint_id: ENDPOINT_ID,
        submission_blob_encrypted: sealed,
      }),
    } as unknown as Pick<FormSubmissionStore, 'findById'>,
    getFormSubmissionPiiKey: () => PII_KEY,
  });
  return adapter;
};

const successPage = (render: ReadonlyArray<{ type: string; data: unknown; label?: string }> | null) =>
  renderIntakeFormSuccessHtml({
    display_name: 'Acme',
    success_message: 'Thanks — we got it.',
    receipt: null,
    render,
  });

it('shows the same named clock on a visitor’s card, table and file, falling back to the server', () => {
  const instant = '2026-12-25T01:30:00.000Z';
  const html = (timeZone?: string) => renderIntakeFormSuccessHtml({
    display_name: 'Acme', success_message: 'Thanks', receipt: null, timeZone,
    render: [
      { type: 'summary', data: { fields: [{ label: 'Booked', value: instant, format: 'datetime' }] } },
      { type: 'table', data: { columns: [{ field: 'start', format: 'datetime' }, { field: 'day', format: 'datetime' }],
        rows: [{ start: Date.parse(instant), day: '2026-12-28' }] } },
      { type: 'file_artifact', data: { filename: 'ticket.pdf', mime_type: 'application/pdf',
        sha256: 'a'.repeat(64), record_id: 'ticket', generated_at: Date.parse(instant) } },
    ],
  });
  const machine = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Tokyo';
    const page = html('America/Los_Angeles');
    expect(page.match(/Dec 24, 2026, 05:30 PM PST/g)).toHaveLength(3);
    expect(page).toContain('Dec 28, 2026');
    expect(page).not.toContain('Dec 28, 2026,');
    for (const zone of [undefined, 'No/SuchPlace']) expect(html(zone).match(/Dec 25, 2026, 10:30 AM (?:GMT\+9|JST)/g)).toHaveLength(3);
    expect(page).toContain(instant);
  } finally {
    if (machine === undefined) delete process.env.TZ; else process.env.TZ = machine;
  }
});

const CHECKOUT_BUTTON = {
  label: 'Proceed to payment',
  url: 'https://checkout.stripe.com/c/pay/cs_live_abc',
};

describe('the adapter no longer drops the run output', () => {
  it('carries `output.render` through to the coordinator seam', async () => {
    const adapter = await adapterHarness({
      kind: 'completed',
      output: { render: [{ type: 'link_button', data: [CHECKOUT_BUTTON] }], sidebar: [] },
    });

    const outcome = await adapter({ submission_id: 'sub_1', form_config: formConfig() });

    expect(outcome.kind).toBe('completed');
    // Before slice 2 this was `{ kind: 'completed' }` and the blocks died here.
    expect(outcome).toMatchObject({
      render: [{ type: 'link_button', data: [CHECKOUT_BUTTON] }],
    });
  });

  it('carries an EMPTY render for a recipe that declares no output — not undefined', async () => {
    const adapter = await adapterHarness({
      kind: 'completed',
      output: { render: [], sidebar: [] },
    });
    const outcome = await adapter({ submission_id: 'sub_1', form_config: formConfig() });
    expect(outcome).toEqual({ kind: 'completed', render: [] });
  });

  it('a HELD run carries no blocks — it has produced no output to show', async () => {
    const adapter = await adapterHarness({ kind: 'held' });
    const outcome = await adapter({ submission_id: 'sub_1', form_config: formConfig() });
    // Parked at the D-157 gate. The thank-you it gets is honest; inventing a
    // page for it would not be.
    expect(outcome).toEqual({ kind: 'held' });
  });
});

describe('the blocks reach the visitor page', () => {
  it('renders a checkout link_button as a real, navigable anchor', () => {
    const html = successPage([{ type: 'link_button', data: [CHECKOUT_BUTTON] }]);
    expect(html).toContain('href="https://checkout.stripe.com/c/pay/cs_live_abc"');
    expect(html).toContain('Proceed to payment');
    // …and it is the shared block, not a second renderer.
    expect(html).toContain('class="block link-button-block"');
  });

  it('renders the other block kinds a recipe can return', () => {
    const html = successPage([
      { type: 'text', data: 'Your quote is ready.' },
      { type: 'summary', data: { fields: [{ label: 'Total', value: '£125.00' }] } },
    ]);
    expect(html).toContain('Your quote is ready.');
    expect(html).toContain('Total');
    expect(html).toContain('£125.00');
  });

  it('puts the blocks ABOVE the receipt — the thing to ACT on is not buried', () => {
    const html = renderIntakeFormSuccessHtml({
      display_name: 'Acme',
      success_message: 'Thanks',
      receipt: {
        reference_id: 'sub_1',
        submitted_at: 1_700_000_000_000,
        fields_echo: [{ label: 'Email', value: 'lead@example.com' }],
      } as never,
      render: [{ type: 'link_button', data: [CHECKOUT_BUTTON] }],
    });
    expect(html.indexOf('Proceed to payment')).toBeLessThan(html.indexOf('lead@example.com'));
  });
});

describe('the visitor page renders with the PUBLIC context', () => {
  it("does not print the owner's internal recipe_id onto a public page", () => {
    const html = successPage([{
      type: 'button',
      data: { kind: 'recipe.run', label: 'Follow up', recipe_id: 'internal-triage-recipe' },
    }]);
    expect(html).not.toContain('internal-triage-recipe');
    expect(html).not.toContain('Recipes result panel');
    // The label the recipe supplied still shows — we drop OUR chrome, not the
    // author's content.
    expect(html).toContain('Follow up');
  });

  it('does not render a Copy button the page CSP could never run', () => {
    // The reception CSP is `script-src 'none'`. An interactive control here is
    // not merely unstyled — it is DEAD.
    const html = successPage([{ type: 'copyable', data: 'ORDER-123' }]);
    expect(html).toContain('ORDER-123');
    expect(html).not.toContain('data-action="copy"');
    expect(html).not.toContain('<button');
  });

  it('withholds the substrate internals of a file artifact from the visitor', () => {
    const html = successPage([{
      type: 'file_artifact',
      data: {
        record_id: 'file_rec_9f3',
        filename: 'invoice.pdf',
        mime_type: 'application/pdf',
        sha256: 'abc123',
        origin: { submission_id: 'sub_1', task_id: 'task_internal_42' },
      },
    }]);
    expect(html).toContain('invoice.pdf');           // their own file
    expect(html).not.toContain('file_rec_9f3');      // a warehouse row id
    expect(html).not.toContain('task_internal_42');  // the owner's work item
  });
});

describe('the href fence holds over RUN OUTPUT, not just authored config', () => {
  // This is the surface slice 2 opens. An authored link button was typed by the
  // owner into their reception page; a RUN-produced one is whatever the recipe
  // computed — and on a public form the recipe's inputs are reachable from what
  // an anonymous stranger just submitted. Escaping does not help here:
  // `javascript:alert(1)` survives htmlEscape intact and stays a live href.
  it.each([
    ['javascript:', 'javascript:alert(document.domain)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['plain http', 'http://phish.example/pay'],
  ])('DROPS a %s url a recipe put in a link_button', (_name, url) => {
    const html = successPage([{
      type: 'link_button',
      data: [{ label: 'Pay now', url }],
    }]);
    expect(html).not.toContain(url);
    expect(html).not.toContain('Pay now');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="data:');
  });

  it('drops only the bad row and still hands over the good one', () => {
    const html = successPage([{
      type: 'link_button',
      data: [{ label: 'Evil', url: 'javascript:alert(1)' }, CHECKOUT_BUTTON],
    }]);
    expect(html).not.toContain('Evil');
    expect(html).toContain('Proceed to payment');
  });

  it('escapes what a recipe puts in a text block', () => {
    const html = successPage([{ type: 'text', data: '<img src=x onerror=alert(1)>' }]);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});

describe('a visitor reads what came out of the run first', () => {
  const seen = (html: string): string => html.replace(/<details[\s\S]*?<\/details>/gu, '').replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim();
  const rows = (...fields: Array<[label: string, value: unknown]>) => ({ type: 'summary', data: { fields: fields.map(([label, value]) => ({ label, value })) } });

  it('how the recipe works stands closed below, and nothing of it is gone', () => {
    const html = renderReceptionOutputBlocks([rows(['Service', 'Table fitting'], ['Mutation', 'One booking created'], ['Provider cache', 'Disabled'], ['Model calls', 0])]);
    expect(seen(html)).toBe('Service Table fitting');
    expect(html).toContain('<summary>Technical details</summary>');
    expect(html.slice(html.indexOf('Technical details')).replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim())
      .toBe('Technical details Mutation One booking created Provider cache Disabled Model calls 0');
  });

  it('a part that a skipped step left empty is no gap on the page', () => {
    expect(seen(renderReceptionOutputBlocks([rows(['Booked', 'yes']), { type: 'json', label: 'Booking response', data: null }]))).toBe('Booked yes');
    const nothing = 'There is nothing to show here.';
    for (const blocks of [[{ type: 'json', label: 'Orders', data: null }], [{ type: 'summary', data: {} }], [{ type: 'record_fields', data: { name: 'Alder' } }], [{ type: 'filter', data: null }],
      [{ type: 'json', data: { links: [{ href: 'https://example.com/1', rel: 'self' }] } }]]) expect(seen(renderReceptionOutputBlocks(blocks))).toBe(nothing);
    // How the recipe works is no result either, and stays closed below the sentence.
    for (const more of [[], [{ type: 'json', data: null }]]) {
      const html = renderReceptionOutputBlocks([rows(['Mutation', 'None'], ['Provider cache', 'Disabled']), ...more]);
      expect(seen(html)).toBe(nothing);
      expect(html).toContain('Provider cache');
    }
  });

  it('an empty part beside the only answer does not keep that answer closed and raw', () => {
    const answer = { type: 'json', data: { total_money: { amount: 1250, currency: 'USD' }, checkout: 'https://shop.example.com/pay/2041' } };
    for (const empty of [{ type: 'text', data: '' }, { type: 'summary', data: { fields: [] } }, { type: 'ai_analysis', data: null }, { type: 'filter', data: null }, { type: 'record_fields', data: { name: 'Alder' } }]) {
      const html = renderReceptionOutputBlocks([empty, answer]);
      expect([empty.type, seen(html)]).toEqual([empty.type, 'Total money $12.50 Checkout shop.example.com /pay/2041']);
      expect(html).toContain('<a class="web-link" href="https://shop.example.com/pay/2041"');
    }
  });

  it('a step that ran and found nothing says so, and one that did not run is no gap', () => {
    const card = rows(['Account', 'Alder']);
    expect(seen(renderReceptionOutputBlocks([card, { type: 'json', label: 'Invoices', data: { invoices: [] } }]))).toBe('Account Alder Invoices None');
    expect(seen(renderReceptionOutputBlocks([card, { type: 'json', label: 'Invoices', data: [] }]))).toBe('Account Alder Invoices None');
    expect(seen(renderReceptionOutputBlocks([{ type: 'json', data: { open_invoices: [] } }, { type: 'json', data: { paid: 3 } }]))).toBe('Open invoices None Paid 3');
    expect(seen(renderReceptionOutputBlocks([card, { type: 'json', data: [] }, { type: 'json', label: 'Invoices', data: null }]))).toBe('Account Alder');
  });

  it('a card that is only a sentence is read as one', () => {
    expect(seen(renderReceptionOutputBlocks([{ type: 'summary', data: 'Your document is on its way.' }]))).toBe('Your document is on its way.');
    expect(seen(renderReceptionOutputBlocks([{ type: 'summary', label: 'Pass rate', data: 0 }]))).toBe('Pass rate 0');
  });

  it('a card that is a whole record, as the quotes give it, shows the price', () => {
    const html = renderReceptionOutputBlocks([{ type: 'summary', label: 'Price', data: {
      currency: 'EUR', figures: [{ label: 'Walnut table × 2', amount: '2480.00' }, { label: 'Delivery', amount: '60.00' }], total: '2540.00', valid_until: '2027-01-06',
    } }]);
    expect(seen(html)).toBe('Price Currency EUR Figures Label Amount Walnut table × 2 2480.00 Delivery 60.00 Total 2540.00 Valid until 2027-01-06');
  });

  it('⛔ a button or a file that is not there stays a visible gap, and so does a part nobody knows', () => {
    const html = seen(renderReceptionOutputBlocks([rows(['Total', '€125.00']), { type: 'link_button', data: null }, { type: 'file_artifact', data: null }, { type: 'hologram', data: { a: 1 } }]));
    expect(html).toContain('There is no link here.');
    expect(html).toContain('There is no file here.');
    expect(html).toContain('hologram');
  });

  it('an answer in code alone is written out: a table, amounts, links and times on the named clock, once', () => {
    const html = renderReceptionOutputBlocks([{ type: 'json', label: 'Orders', data: { orders: [{
      id: 'CAISENgvlJ6jLWAzERDzjyHVybY', number: 'W-2041', created_at: '2026-12-22T09:12:44Z', total_money: { amount: 124000, currency: 'EUR' },
      items: [{ name: 'Walnut table', quantity: 1 }], receipt_url: 'https://example.com/r/77',
    }], next_cursor: 'eyJvZmZzZXQiOjJ9' } }], 'Europe/Madrid');
    expect(seen(html)).toContain('W-2041');
    for (const shown of ['€1,240.00', 'Dec 22, 2026, 10:12 AM GMT+1', 'Walnut table (Quantity: 1)', 'CAISENgvlJ6jLWAzERDzjyHVybY', 'There may be more.']) expect(seen(html)).toContain(shown);
    expect(html).toContain('<a class="web-link" href="https://example.com/r/77" target="_blank" rel="noopener noreferrer"');
    expect(html.match(/>Orders</gu)).toHaveLength(1);
    expect(html).not.toContain('<pre');
  });
});

describe('an UNPAIRED form is byte-for-byte what D-149 shipped', () => {
  // Every intake form in existence today has no paired recipe. If any of them
  // moved a byte, slice 2 broke the D-149 default rather than extending it.
  it('renders identically for no blocks, empty blocks, and null', () => {
    const baseline = renderIntakeFormSuccessHtml({
      display_name: 'Acme',
      success_message: 'Thanks — we got it.',
      receipt: null,
    });
    expect(successPage(null)).toBe(baseline);
    expect(successPage([])).toBe(baseline);
  });
});
