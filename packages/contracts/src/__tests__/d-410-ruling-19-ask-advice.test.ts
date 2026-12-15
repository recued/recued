/** D-410 ruling 19 — the AI's advice on the owner's ask: what a model's answer becomes (`parseOwnerAskAdvice`), and
 *  where the owner's switch is read (`ownerOperationAsksAdvice`). The lean moves only toward caution. */
import { describe, expect, it } from 'vitest';
import {
  OWNER_ASK_ADVICE_POINT_MAX_CHARS, OWNER_OPERATION_SCOPE, ownerOperationAsksAdvice, parseOwnerAskAdvice,
  type ScanFn,
} from '../index.js';

describe('D-410 ruling 19 — a model\'s answer as advice', () => {
  it('reads the JSON it was asked for, as text, in a code fence, or already parsed', () => {
    const answer = { points: ['The refund is ten times what the email asks for.'], lean: 'closer' };
    expect(parseOwnerAskAdvice(JSON.stringify(answer))).toEqual(answer);
    expect(parseOwnerAskAdvice(`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``)).toEqual(answer);
    expect(parseOwnerAskAdvice({ points: [], lean: 'routine' })).toEqual({ points: [], lean: 'routine' });
  });

  it('a lean that is not "routine" is "closer", a missing one included: only toward caution', () => {
    for (const lean of [undefined, 'Routine', 'approve', 'fine', 3, null]) {
      expect(parseOwnerAskAdvice({ points: [], lean })?.lean).toBe('closer');
    }
  });

  it('keeps at most four points, each on one line and capped, and drops what is not one', () => {
    const long = 'x'.repeat(OWNER_ASK_ADVICE_POINT_MAX_CHARS + 50);
    const read = parseOwnerAskAdvice({ lean: 'closer', points: ['  one\n  line  ', 7, '', '   ', long, 'three', 'four', 'five'] });
    expect(read?.points).toEqual(['one line', `${'x'.repeat(OWNER_ASK_ADVICE_POINT_MAX_CHARS - 1)}…`, 'three', 'four']);
    expect(parseOwnerAskAdvice({ lean: 'routine', points: 'not a list' })?.points).toEqual([]);
  });

  it('an answer that holds no object is none', () => {
    for (const body of ['not json', '[1,2]', 'null', 42, null, undefined]) expect(parseOwnerAskAdvice(body)).toBeNull();
  });
});

describe('D-410 ruling 19 — the owner\'s switch, on the op\'s own row', () => {
  const scanOf = (value: Record<string, unknown> | null): ScanFn => ((scope: string, segments: readonly string[]) =>
    scope === OWNER_OPERATION_SCOPE && value !== null && segments[0] === 'acme-payouts' && segments[1] === 'acme.payouts.refund'
      ? [{ segments: ['acme-payouts', 'acme.payouts.refund'], value }] : []) as unknown as ScanFn;
  const asks = (value: Record<string, unknown> | null): boolean =>
    ownerOperationAsksAdvice({ scan: scanOf(value), ingredient_id: 'acme-payouts', operation_id: 'acme.payouts.refund' });

  it('on only when the row says true; any other value, no row, or no store is off', () => {
    expect(asks({ ask_advice: true, op_hash: 'h' })).toBe(true);
    for (const value of [{ ask_advice: 'true' }, { ask_advice: 1 }, { ask_advice: false }, { risk: 'write' }, null]) {
      expect(asks(value)).toBe(false);
    }
    expect(ownerOperationAsksAdvice({ ingredient_id: 'acme-payouts', operation_id: 'acme.payouts.refund' })).toBe(false);
  });
});
