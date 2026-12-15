/** D-410 ruling 18 — what an AI step's reading reaches in a check's recipe (`aiOutputReachOfSteps`, `ai-decided-writes.ts`):
 *  the values a step's output holds (decided), only which record a read fetched or whether a step ran (selected), or
 *  nothing. Every case that reaches is paired with one that must not, so the tracer cannot pass by reaching everything. */
import { describe, expect, it } from 'vitest';
import { aiOutputReachOf, aiOutputReachOfSteps, referableStepIds, type AiOutputReach } from '../index.js';

type Step = Record<string, unknown>;
const AI = new Set(['ai']);
const ai: Step = { id: 'ai', op: 'core.ai.extract', args: { 'llm.data': '{{config.note}}', 'llm.fields': ['bill_id'] } };
/** Each step's reach, the reads being the steps that call a pack's op. */
const reachOf = (...steps: Step[]): Record<string, AiOutputReach> => {
  const reads = new Set(steps.filter((step) => step.id !== 'ai' && typeof step.op === 'string').map((step) => step.id as string));
  return Object.fromEntries(aiOutputReachOfSteps({ steps }, AI, reads));
};
const read = (id: string, args: Record<string, unknown>, extra: Step = {}): Step => ({ id, op: 'acme.payouts.approval.get', args, ...extra });

describe('D-410 ruling 18 — how far an AI step\'s reading reaches each step of a check\'s recipe', () => {
  it('an AI step decides what it returns, and a step that computes from it decides as much; one that does not, nothing', () => {
    expect(reachOf(ai, { id: 'tidy', transform: 'trim', input: '{{step.ai.bill_id}}' }, { id: 'own', transform: 'trim', input: '{{config.bill}}' }))
      .toEqual({ ai: 'decided', tidy: 'decided' });
  });

  it('a read whose argument or loop an AI fills only selects: its output is its system\'s; one the AI never reaches is clean', () => {
    expect(reachOf(ai, read('approval', { bill_id: '{{step.ai.bill_id}}' }), read('each', { bill_id: '{{item}}' }, { foreach: '{{step.ai.bills}}' }),
      read('own', { bill_id: '{{config.bill}}' }))).toEqual({ ai: 'decided', approval: 'selected', each: 'selected' });
  });

  it('a read whose connection an AI picks reads a system the AI chose: decided', () => {
    expect(reachOf(ai, read('approval', { bill_id: '{{config.bill}}' }, { connection: '{{step.ai.which}}' })).approval).toBe('decided');
  });

  it('what is computed from a selected read stays selected, and one decided value makes the whole step decided', () => {
    expect(reachOf(ai, read('approval', { bill_id: '{{step.ai.bill_id}}' }),
      { id: 'payee', transform: 'trim', input: '{{step.approval.payee}}' },
      read('bill', { bill_id: '{{step.approval.bill_id}}' }),
      { id: 'mixed', transform: 'template', template: '{{step.approval.payee}} {{step.ai.note}}' }))
      .toEqual({ ai: 'decided', approval: 'selected', payee: 'selected', bill: 'selected', mixed: 'decided' });
  });

  it('a condition that reads an AI\'s output only decides whether the step runs: selected, on a read or a transform', () => {
    for (const condition of ['skip_when', 'fail_on', 'stop_when']) {
      expect(reachOf(ai, read('approval', { bill_id: '{{config.bill}}' }, { [condition]: '{{step.ai.skip}} equal true' }),
        { id: 'tidy', transform: 'trim', input: '{{config.bill}}', [condition]: '{{step.ai.skip}} equal true' }))
        .toEqual({ ai: 'decided', approval: 'selected', tidy: 'selected' });
    }
  });

  it('a field a `defaults` step publishes as a step of its own carries what it holds', () => {
    const steps = [ai, { id: 'filled', transform: 'defaults', fields: { payee: '{{step.ai.payee}}', fallback: 'acct_ana' } }];
    const reach = aiOutputReachOfSteps({ steps }, AI, new Set());
    expect(Object.fromEntries(reach)).toEqual({ ai: 'decided', filled: 'decided', payee: 'decided' });
    const ids = referableStepIds({ steps });
    expect(aiOutputReachOf({ source: 'step.payee' }, reach, ids)).toBe('decided');
    expect(aiOutputReachOf({ source: 'step.fallback' }, reach, ids)).toBeUndefined();
  });

  it('settles whatever the steps\' order: a step listed before the one it refers to is read again', () => {
    expect(reachOf({ id: 'tidy', transform: 'trim', input: '{{step.approval.payee}}' }, read('approval', { bill_id: '{{step.ai.id}}' }), ai))
      .toEqual({ ai: 'decided', approval: 'selected', tidy: 'selected' });
  });

  it('a reference Recued cannot place may be any step: it takes the strongest reach there is, and none when no AI reaches', () => {
    expect(reachOf(ai, read('approval', { bill_id: '{{config.bill}}' }), { id: 'pick', transform: 'trim', input: '{{step.{{config.which}}.payee}}' },
      { id: 'all', transform: 'trim', input: '{{step}}' }, { id: 'typo', transform: 'trim', input: '{{step.aproval.payee}}' }))
      .toEqual({ ai: 'decided', pick: 'decided', all: 'decided', typo: 'decided' });
    const reads = new Set(['approval']);
    const clean = aiOutputReachOfSteps({ steps: [read('approval', { bill_id: '{{config.bill}}' }),
      { id: 'pick', transform: 'trim', input: '{{step.{{config.which}}.payee}}' }] }, new Set(), reads);
    expect(Object.fromEntries(clean)).toEqual({});
  });

  it('a key can be a reference: an AI\'s output naming a field decides it', () => {
    expect(reachOf(ai, { id: 'shaped', transform: 'template', fields: { '{{step.ai.field}}': 'approved' } }),
    ).toEqual({ ai: 'decided', shaped: 'decided' });
  });

  it('an output reads its steps by a bare path as well as a template, and nothing else of the recipe', () => {
    const steps = [ai, read('approval', { bill_id: '{{step.ai.bill_id}}' }), read('own', { bill_id: '{{config.bill}}' })];
    const reach = aiOutputReachOfSteps({ steps }, AI, new Set(['approval', 'own']));
    const ids = referableStepIds({ steps });
    expect(aiOutputReachOf({ type: 'summary', source: 'step.approval', label: 'Approval' }, reach, ids)).toBe('selected');
    expect(aiOutputReachOf({ type: 'summary', source: 'step.own', label: 'Own' }, reach, ids)).toBeUndefined();
    expect(aiOutputReachOf({ type: 'summary', source: 'step.own', label: '{{step.ai.title}}' }, reach, ids)).toBe('decided');
    expect(aiOutputReachOf({ type: 'summary', source: 'step.ai', label: 'Gist' }, reach, ids)).toBe('decided');
  });
});
