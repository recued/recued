/** Two checks follow a value through a recipe before it runs: whether an AI decided what a send says (the owner is asked
 *  first), and whether an address reaches an AI (it is hidden). Each had a pattern of its own for `{{…}}`, narrower than what
 *  a run fills in, and what the pattern could not read, the check passed: `{{step}}`, a column called `First name`.
 *
 *  So here a run is the judge. Every way of writing a name is run on the engine, and wherever the value arrives, the check
 *  has to have said so. */
import { describe, expect, it } from 'vitest';
import { aiDecidedWriteSteps, resolveDeep, tracePiiFlow, type NamespaceStores } from '@recued/contracts';
import { executeRecipe, type ExecutionContext } from '@recued/engine';

type Step = Record<string, unknown>;

/** What reaches the step called `at` when these steps run and each other ingredient gives `gives`. */
const reaches = async (steps: readonly Step[], at: string, gives: unknown): Promise<string> => {
  const stores = { vault: {}, config: { which: 'found' }, context: {}, meta: {}, step: {} } as NamespaceStores;
  let got = '';
  await executeRecipe({
    recipe: { recipe_id: 'probe', version: 1, ttl: 0, metadata: { name: 'p' }, variables: {}, prefetch_steps: [], steps, output: { render: [] } },
    stores,
    ingredientExecutor: async (slug: string, input: unknown) => {
      if (slug !== at) return gives;
      got += JSON.stringify(resolveDeep(input, stores));
      return { ok: true };
    },
  } as never as ExecutionContext);
  return got;
};

/** Each way of putting a name into a value. */
const SHAPES: readonly ((name: string) => unknown)[] = [
  (name) => `{{${name}}}`, (name) => `Hi {{${name}}}`, (name) => `{{ ${name} }} `, (name) => ({ a: `{{${name}}}` }), (name) => [`{{${name}}}`],
];

/** Each way from a value to the last step: at once, or through steps between. */
const waysTo = (last: (value: unknown, more?: Step) => Step): Readonly<Record<string, (value: unknown) => readonly Step[]>> => ({
  'at once': (v) => [last(v)],
  'through a default': (v) => [{ id: 'between', transform: 'default', value: v, fallback: 'none' }, last('{{step.between}}')],
  'through a template': (v) => [{ id: 'between', transform: 'template', template: typeof v === 'string' ? v : JSON.stringify(v) }, last('{{step.between}}')],
  'through a pick': (v) => [{ id: 'between', transform: 'pick', source: { x: v } }, last('{{step.between}}')],
  'through a map over it': (v) => [{ id: 'between', transform: 'map', array: v, expression: 'Hi {{item}}' }, last('{{step.between}}')],
  'through a map that writes it': (v) => [{ id: 'between', transform: 'map', array: ['a'], expression: v }, last('{{step.between}}')],
  'in a loop over it': (v) => [last('{{item}}', { foreach: v })],
  'in a loop over it, in a text': (v) => [last('Hi {{item}}', { foreach: v })],
  'in a loop over it, with a format': (v) => [last('{{item:number}}', { foreach: v })],
  'in a loop over a list with it': (v) => [last('{{item.a}}', { foreach: [{ a: v }] })],
});

describe('what a run hands over, the check before it has seen', () => {
  it("an AI's words in a send: the owner is asked, however they got there", async () => {
    const words = 'the words of the AI', names = ['step', 'step.', 'step.found', 'step.found.', 'step.found.text', 'step.found.text:date', 'step.found.list', 'step.found.list.0'];
    const send = (text: unknown, more: Step = {}): Step => ({ id: 'send', ingredient: 'mail-send', input: { to: 'ada@example.com', text }, ...more });
    let arrived = 0;
    const unseen: string[] = [];
    for (const [way, build] of Object.entries(waysTo(send))) for (const name of names) for (const shape of SHAPES) {
      const steps = [{ id: 'found', ingredient: 'ai-summarize', input: { 'llm.data': 'x' } }, ...build(shape(name))];
      if (!(await reaches(steps, 'mail-send', { text: words, list: [words] })).includes(words)) continue;
      arrived += 1;
      const asks = aiDecidedWriteSteps({ steps }, new Set(['found']), (step) => (step.id === 'send' ? { risk: 'write', reach: 'others' } : undefined));
      if (!asks.has('send')) unseen.push(`${way}: ${JSON.stringify(shape(name))}`);
    }
    expect(arrived).toBeGreaterThan(100);
    expect(unseen).toEqual([]);
  });

  it('an address in what an AI is asked: the check says it reaches the AI, whatever its column is called', async () => {
    const address = 'ada@example.com';
    const ask = (data: unknown, more: Step = {}): Step => ({ id: 'ask', ingredient: 'ai-summarize', input: { 'llm.data': data }, ...more });
    let arrived = 0;
    const unseen: string[] = [];
    for (const column of ['email', 'First name', 'Größe', 'from/to', 'a:b', 'who?', '@type', '0']) {
      for (const name of ['step', 'step.', 'step.found', 'step.found.rows', 'step.found.rows.0', `step.found.rows.0.${column}`, `step.found.rows.0.${column}:date`]) {
        for (const [way, build] of Object.entries(waysTo(ask))) for (const shape of SHAPES) {
          const steps = [{ id: 'found', ingredient: 'sheet-read', input: {} }, ...build(shape(name))];
          if (!(await reaches(steps, 'ai-summarize', { rows: [{ [column]: address }] })).includes(address)) continue;
          arrived += 1;
          const { findings } = tracePiiFlow({ steps }, (step) => (step.ingredient === 'sheet-read' ? { [`rows.[].${column}`]: ['email'] } : undefined));
          if (findings.find(({ step_id }) => step_id === 'ask')?.verdict !== 'pii_reaches_llm') unseen.push(`${way}: ${JSON.stringify(shape(name))}`);
        }
      }
    }
    expect(arrived).toBeGreaterThan(1_000);
    expect(unseen).toEqual([]);
  }, 60_000);
});
