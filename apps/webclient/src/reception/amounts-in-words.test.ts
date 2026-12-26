/** An amount is written one way on every page of customer work: £640.00. One job said "£640.00 outstanding" on its bill and
 *  "640.0000 GBP outstanding" in its heading (a story, 2026-12-24). The words themselves are tested where they are made
 *  (`exactAmountText`, packages/contracts); this keeps the pages from putting an amount and its currency together by hand. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('.', import.meta.url));
/** `${row.amount} ${row.currency}`, or row.amount + ' ' + row.currency. */
const BY_HAND = /\} \$\{(?!exactAmountText\()[^{}]*currency\b|\+ ?' ' ?\+ ?[\w.!?]*currency\b/iu;

it('no page of customer work writes an amount with its currency by hand', () => {
  for (const line of ['`${row.amount} ${row.currency}`', '`Freight ${e(freight.amount)} ${e(currency)}`', "job.payment.outstanding + ' ' + job.currency", "owed+' '+report.job.currency"]) expect(line).toMatch(BY_HAND);
  const files = readdirSync(HERE).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'));
  expect(files).toContain('customer-work-panel.ts');
  const found = files.flatMap(name => readFileSync(HERE + name, 'utf8').split('\n').flatMap((line, at) => BY_HAND.test(line) ? [`${name}:${at + 1}`] : []));
  expect(found, 'write it with exactAmountText(amount, currency)').toEqual([]);
});
