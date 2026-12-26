/** The billing pages name a payment, a credit or a refund by its amount and day; its code stands folded (a story, 2026-12-25:
 *  "Corrected payment 6f0c1a52-…", "Prepared by paired client web_…", "£100.00 recorded outstanding"). */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addRecordCodes, choiceNames } from './customer-record-codes.js';

interface Node { tag: string; text: string; attributes: Record<string, string>; children: Node[] }
const node = (tag: string): Node & Record<string, unknown> => {
  const made: Node & Record<string, unknown> = { tag, text: '', attributes: {}, children: [],
    setAttribute(name: string, value: string) { made.attributes[name] = value; }, appendChild(child: Node) { made.children.push(child); } };
  Object.defineProperty(made, 'textContent', { set(value: string) { made.text = value; }, get: () => made.text });
  return made;
};
const show = (codes: Parameters<typeof addRecordCodes>[2]): Node => {
  const card = node('article');
  addRecordCodes({ createElement: node } as unknown as Document, card as unknown as HTMLElement, codes);
  return card;
};

describe('the codes of a billing entry', () => {
  it('stand folded below it, each under what it is, and a missing one leaves no line', () => {
    const [fold] = show([['Payment', 'pay-1'], ['Prepared in app', 'web_1'], ['Reviewed run', undefined], ['Approved by', null]]).children;
    expect(fold).toMatchObject({ tag: 'details', attributes: { 'data-record-codes': '' } });
    expect(fold!.children.map(child => [child.tag, child.text])).toEqual([['summary', 'Technical details'], ['p', 'Payment: pay-1'], ['p', 'Prepared in app: web_1']]);
    expect(show([['Reviewed run', undefined]]).children).toEqual([]);
  });

  it('come back at the end of a name only where two choices read the same', () => {
    expect(choiceNames([{ name: '£20.00 · 1 December 2026', code: 'aaaa-1111' }, { name: '£20.00 · 1 December 2026', code: 'bbbb-2222' }, { name: '£5.00 · 2 December 2026', code: 'cccc-3333' }]))
      .toEqual(['£20.00 · 1 December 2026 · ending 1111', '£20.00 · 1 December 2026 · ending 2222', '£5.00 · 2 December 2026']);
  });
});

const HERE = fileURLToPath(new URL('.', import.meta.url));
const pages = readdirSync(HERE).filter(name => /^(?:customer|quote)-.*\.ts$/u.test(name) && !/\.test\.ts$|styles/u.test(name))
  .map(name => ({ name, text: readFileSync(HERE + name, 'utf8') }));

it('no customer work page writes a code of its records in a sentence, a heading or a button', () => {
  /** `Payment ${p.payment_id}`, 'Account ' + saved.account_id: a word a person reads, then a code. */
  const CODE = /[A-Za-z]{3,}[^`'$]* \$\{[\w.!?]*(?:prepared_by|actor|(?:account_payment|payment|credit|refund|correction|account|run|job|completion)_id|(?:credit|refund)_ref)\}|'[A-Z][a-z]+ ' ?\+ ?[\w.!?]*(?:_id|_ref)\b/gu;
  for (const line of ['`Payment ${p.account_payment_id} · x`', '`Prepared by paired client ${entry.prepared_by}.`', '`Refund ${a.refund?.refund_ref}`', '`Reviewed run: ${entry.run_id}`', "'Account ' + saved.account_id"]) expect(line.match(CODE), line).not.toBeNull();
  expect(pages.length).toBeGreaterThan(25);
  // The receipt of a sign-off keeps its codes in a fold of its own.
  const found = pages.filter(page => page.name !== 'quote-signoff-receipt.ts')
    .flatMap(page => page.text.split('\n').flatMap((line, at) => [...line.matchAll(CODE)].map(([words]) => `${page.name}:${at + 1}: ${words}`)));
  expect(found, 'fold it with addRecordCodes').toEqual([]);
});

it('says what is "still to pay", never "recorded outstanding"', () => {
  expect(pages.filter(page => /recorded outstanding|paired client/iu.test(page.text)).map(page => page.name)).toEqual([]);
});
