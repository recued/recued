/** D-410 ruling 22, step 3b — a dish's History says who let each run's held actions through, in the owner's words. */
import { describe, expect, it } from 'vitest';
import type { RunDecision } from '@recued/contracts';

import { runDecisionWords } from '../run-decision-words.js';

let n = 0;
const decision = (over: Partial<RunDecision> & Pick<RunDecision, 'by' | 'verdict'>): RunDecision =>
  ({ decision_id: `d${++n}`, chain_id: 'run-1', at: n, step_id: 'pay', ...over });
const BOSS = 'The boss\'s yes';
const bossSaid = (answer: 'yes' | 'no' | 'expired' | 'withdrawn', verdict: RunDecision['verdict']) =>
  decision({ by: 'colleague', verdict, colleague: { name: BOSS, answer, ...(answer === 'yes' || answer === 'no' ? { by: 'boss@acme.test' } : {}) } });
const bossCheck = (verdict: RunDecision['verdict']) =>
  decision({ by: 'check', verdict, check: { check_id: 'boss', name: BOSS, kind: 'person' } });

describe('D-410 ruling 22, step 3b — who let a run\'s held actions through, in words', () => {
  it('a colleague\'s yes and the owner\'s: said once each, the colleague\'s check not again', () => {
    expect(runDecisionWords([bossSaid('yes', 'let_through'), decision({ by: 'owner', verdict: 'let_through', via: 'ui' }),
      bossCheck('let_through')])).toBe('boss@acme.test said yes, you approved');
    expect(runDecisionWords([bossSaid('no', 'refused'), bossCheck('refused')])).toBe('boss@acme.test said no');
    expect(runDecisionWords([bossSaid('expired', 'refused'), bossCheck('refused')])).toBe(`Nobody answered "${BOSS}" in time`);
    expect(runDecisionWords([bossSaid('withdrawn', 'refused')])).toBe(`You stopped waiting for "${BOSS}"`);
  });

  it('a check that vouched, the lift that opened the call, and Recued\'s AI when it confirmed', () => {
    const finance = decision({ by: 'check', verdict: 'let_through', check: { check_id: 'finance', name: 'Approval in Acme', kind: 'op', tested: true } });
    expect(runDecisionWords([finance, decision({ by: 'lift', verdict: 'let_through', lift: { as: 'known', on: 'evidence' } })]))
      .toBe('Your check "Approval in Acme" vouched, your lift opened it');
    expect(runDecisionWords([finance, decision({ by: 'lift', verdict: 'let_through',
      lift: { as: 'known', on: 'evidence', ai_confirmed: ['Approval in Acme'] } })]))
      .toBe('Your check "Approval in Acme" vouched, Recued\'s AI confirmed it, your lift opened it');
    expect(runDecisionWords([decision({ by: 'check', verdict: 'refused', check: { check_id: 'finance', name: 'Approval in Acme' },
      because: 'its payee is not the call\'s' })])).toBe('Your check "Approval in Acme" refused it');
  });

  it('the owner\'s own no; a check whose name was not kept is never named by its id', () => {
    expect(runDecisionWords([decision({ by: 'owner', verdict: 'refused' })])).toBe('You declined');
    expect(runDecisionWords([decision({ by: 'check', verdict: 'let_through', check: { check_id: 'chk_7f3a' } })]))
      .toBe('A check of yours vouched');
    // A colleague's check with no answer of theirs kept says what the check did.
    expect(runDecisionWords([bossCheck('let_through')])).toBe(`Your check "${BOSS}" vouched`);
    // Only the check the colleague's answer is for: another colleague's check is still said.
    expect(runDecisionWords([bossSaid('yes', 'let_through'), bossCheck('let_through'),
      decision({ by: 'check', verdict: 'let_through', check: { check_id: 'cfo', name: 'The CFO\'s yes', kind: 'person' } })]))
      .toBe('boss@acme.test said yes, your check "The CFO\'s yes" vouched');
  });

  it('several held actions are each said in turn; the same words twice in one are said once', () => {
    expect(runDecisionWords([
      bossSaid('yes', 'let_through'), decision({ by: 'owner', verdict: 'let_through' }),
      decision({ by: 'owner', verdict: 'let_through', step_id: 'email' }), decision({ by: 'owner', verdict: 'let_through' }),
    ])).toBe('boss@acme.test said yes, you approved; you approved');
  });

  it('nothing the owner would read is no line', () => {
    expect(runDecisionWords([])).toBeUndefined();
    expect(runDecisionWords([decision({ by: 'owner', verdict: 'asked_owner' }),
      decision({ by: 'lift', verdict: 'refused', lift: { as: 'known', on: 'evidence' } })])).toBeUndefined();
  });
});
