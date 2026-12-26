import { describe, expect, it } from 'vitest';
import { replaceElementRefs, resolveDeep, resolveValue, type NamespaceStores } from '../index.js';

/** "message(s)" behind a number (`one-or-many.ts`): "Slack: 1 message(s) visible" was what people read. */
const stores = (step: Record<string, unknown>, item?: Record<string, unknown>): NamespaceStores =>
  ({ config: {}, context: {}, meta: {}, vault: {}, step, ...(item ? { item } : {}) } as NamespaceStores);
const say = (text: string, step: Record<string, unknown> = {}) => resolveValue(text, stores(step));

describe('a word that a recipe leaves open for one or many', () => {
  it('goes by the number before it', () => {
    const visible = (n: unknown) => say('Slack: {{step.n:number}} message(s) visible', { n });
    expect([1, 0, 3, 1234, '1', '7'].map(visible)).toEqual([
      'Slack: 1 message visible', 'Slack: 0 messages visible', 'Slack: 3 messages visible',
      `Slack: ${new Intl.NumberFormat().format(1234)} messages visible`, 'Slack: 1 message visible', 'Slack: 7 messages visible']);
    expect(say('1 file(s) of {{step.of}} item(s)', { of: 2 })).toBe('1 file of 2 items');
  });

  it('finds it behind other words, also behind words that come in as a value', () => {
    expect(say('{{step.a}} matching Auth0 log event(s), {{step.b}} scheduled/error post(s), {{step.c}} My Task(s) and {{step.b}} on-call entry(s)', { a: 1, b: 2, c: 1 }))
      .toBe('1 matching Auth0 log event, 2 scheduled/error posts, 1 My Task and 2 on-call entries');
    expect(say('Mailchimp: {{step.n}} {{step.status}} member(s)', { n: 1, status: 'subscribed' })).toBe('Mailchimp: 1 subscribed member');
    expect(say('{{step.n}} batch(es), {{step.n}} branch(es) in {{step.d}} day(s)', { n: 1, d: 30 })).toBe('1 batch, 1 branch in 30 days');
    expect(say('{{step.n}} mensaje(s) nuevo(s)', { n: 3 })).toBe('3 mensajes nuevos');
    expect(say('{{step.n}}+ day(s), next +{{step.n}} day(s)', { n: 1 })).toBe('1+ days, next +1 day');
  });

  it('leaves the brackets where no number says which', () => {
    for (const [text, step] of [
      ['Run the recipe(s) you want', {}],
      ['{{step.name}} has new item(s)', { name: 'Sprint 1' }],
      ['{{step.n}} found. File(s) are kept', { n: 1 }],
      ['Since {{step.day}} file(s) came in', { day: '2026-10-01' }],
      ['{{step.missing}} item(s)', {}],
      ['Up to {{step.n}} http(s) addresses', { n: 1 }],
      ['f({{step.n}}) * item(s)', { n: 1 }],
    ] as const) expect(say(text, step)).toBe(text.replace(/\{\{step\.(\w+)\}\}/gu, (_ref, name: string) => String((step as Record<string, unknown>)[name] ?? '')));
  });

  it('never touches what comes in as a value', () => {
    expect(say('New mail: {{step.subject}}', { subject: '1 item(s) shipped' })).toBe('New mail: 1 item(s) shipped');
    expect(say('{{step.n}} mail(s): {{step.subject}}', { n: 1, subject: '2 item(s) shipped' })).toBe('1 mail: 2 item(s) shipped');
    expect(resolveDeep({ text: '{{step.subject}}' }, stores({ subject: '1 item(s) shipped' }))).toEqual({ text: '1 item(s) shipped' });
  });

  it('waits for the entry of a list, which a `map` fills in later', () => {
    const written = '{{item.open}} open item(s) of {{step.all}} project(s)';
    const first = resolveValue(written, stores({ all: 1 }), { deferItem: true }) as string;
    expect(first).toBe('{{item.open}} open item(s) of 1 project');
    expect(replaceElementRefs(first, () => '1')).toBe('1 open item of 1 project');
  });

  it('is quick on a long text', () => {
    const line = 'of all these long words before it, {{step.n}} is the number of the file(s). ';
    const started = performance.now();
    expect(say(line.repeat(20_000), { n: 2 })).toBe('of all these long words before it, 2 is the number of the files. '.repeat(20_000));
    // Nothing but the recipe's own words after one number: a word looks back over 200 characters.
    expect(say(`{{step.n}} ${'file(s) '.repeat(20_000)}`, { n: 2 })).toMatch(/^2 (?:files ){10}/u);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
