/** What a workflow's AI step sends, and what it hands on: `executeLLM` with `piiShield`, the way the server calls it.
 *  The hiding itself is `hideInCall`'s (`every-text-of-an-ai-call-hides-people.test.ts` in the transforms). */

import { describe, expect, it, vi } from 'vitest';

import type { IngredientManifest } from '@recued/contracts';
import { PiiKnownValuesUnavailableError, aliasFields, buildKnownValueIndex, createPiiLedgerStore, type PiiKnownValueSource } from '@recued/transforms';

import { executeLLM, type PiiCallShield } from '../executor.js';
import { createQuotaTracker } from '../quota.js';
import type { ContentPart, LLMAdapter, LLMConfig, LLMMessage } from '../types.js';

const ADA = 'Ada Lindqvist';
const ADDRESS = 'Ada.Lindqvist@Nordwerk.example';
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu;
const contacts = (degraded = false): PiiKnownValueSource => ({
  nameOrgIndex: { index: buildKnownValueIndex([{ value: ADA, kind: 'name' }]) },
  resolveIdentifiers: (text) => [...text.matchAll(EMAIL)].map(([value]) => ({ kind: 'email' as const, value })),
  isDegraded: () => degraded,
});
const config: LLMConfig = {
  slot_1: { provider: 'openai', model: 'any', api_key: 'none', speed: 'fast', supports_json: true, modalities: { image: true } },
};

/** One call, with a model that says `says`. `read` is everything it was sent. */
const ask = async (slug: string, input: Record<string, unknown>, says: string | ((read: string) => string), {
  piiShield = {}, known = contacts,
}: { piiShield?: PiiCallShield | undefined; known?: () => PiiKnownValueSource } = {}, shielded = true) => {
  const complete = vi.fn(async (_slot: unknown, messages: LLMMessage[]) => {
    const read = JSON.stringify(messages);
    return { text: typeof says === 'string' ? says : says(read), usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } };
  });
  const manifest = { slug, name: slug, description: slug, author: 'recued', kind: 'ai', category: 'ai', risk_tier: 'read', input: {}, output: {} } as IngredientManifest;
  const result = await executeLLM(manifest, input, {
    config, adapters: () => ({ provider: 'openai', complete }) as unknown as LLMAdapter, quota: createQuotaTracker(), tabProbe: async () => new Set(),
    piiKnownValues: known, ...(shielded ? { piiShield } : {}),
  });
  return { result, read: complete.mock.calls.map(([, messages]) => JSON.stringify(messages)).join('\n') };
};

describe('every text of the step', () => {
  it('the question, the instructions and the data name one person, and the answer has the name', async () => {
    const { result, read } = await ask('ai-prompt', {
      'llm.system_prompt': `You help ${ADA}'s accountant.`,
      'llm.prompt': `What does ${ADA} want? {"from":"${ADDRESS}","sender_name":"${ADA}"}`,
    }, 'pii.Person1 (cap_pii.Person1@d1.invalid) wants the offer.');
    expect(read).not.toMatch(/lindqvist|nordwerk/iu);
    expect(read).toContain("You help pii.Person1's accountant.");
    expect(read).toContain('What does pii.Person1 want? {\\"from\\":\\"cap_pii.Person1@d1.invalid\\",\\"sender_name\\":\\"pii.Person1\\"}');
    expect(result).toBe(`${ADA} (${ADDRESS}) wants the offer.`);
  });

  it('what to look for, and the answers to choose from', async () => {
    const { result, read } = await ask('ai-classify', {
      'llm.data': { sender_name: ADA }, 'llm.categories': [`from ${ADA}`, 'other'], 'llm.context': `${ADA} is a customer`,
    }, JSON.stringify({ category: 'from pii.Person1', confidence: 1, reasoning: 'pii.Person1 sent it.' }));
    expect(read).not.toContain('Lindqvist');
    expect(result).toEqual({ category: `from ${ADA}`, confidence: 1, reasoning: `${ADA} sent it.` });
  });

  it('a text file and a text beside a picture; the picture goes as it is', async () => {
    const picture: ContentPart = { type: 'image', source: { kind: 'base64', media_type: 'image/png', data: 'QWRhIExpbmRxdmlzdA==' } };
    const { result, read } = await ask('ai-prompt', {
      'llm.prompt': 'Who is this?', 'llm.content_parts': [{ type: 'text', text: `Letter of ${ADA}` }, picture, { type: 'text', text: 'The end' }],
    }, 'pii.Person1');
    expect(read).not.toContain('Lindqvist');
    expect(read).toContain('Letter of pii.Person1');
    expect(read).toContain('QWRhIExpbmRxdmlzdA==');
    expect(read.indexOf('Letter of')).toBeLessThan(read.indexOf('The end'));
    expect(result).toBe(ADA);
  });

  it('which model is asked, and how, is nobody\'s name', async () => {
    const known = (): PiiKnownValueSource => ({ ...contacts(), nameOrgIndex: { index: buildKnownValueIndex([{ value: 'Quality', kind: 'name' }, { value: 'Subject', kind: 'name' }]) } });
    const { read } = await ask('ai-classify', {
      'llm.data': [{ Subject: 1, by: 'Quality' }], 'llm.id_field': 'Subject', 'llm.categories': ['Quality_A'], 'llm.model_hint': 'fast',
    }, JSON.stringify([{ Subject: 1, category: 'Quality_A', confidence: 1, reasoning: '' }]), { known });
    expect(read).toMatch(/\\"Subject\\":\s?1/u);
    expect(read).toContain('Quality_A');
    expect(read).not.toMatch(/Quality(?!_A)/u);
  });
});

/** Without the sentence an answer was right and named fewer people: "HS-2061" for "HS-2061 Hoshi Trading". */
describe('what the model is told of stand-ins', () => {
  const TOLD = /whoever reads your answer sees the real one in its place/gu;
  const times = (read: string): number => (read.match(TOLD) ?? []).length;
  it.each<[string, string, Record<string, unknown>]>([
    ['after a function\'s own instructions', 'ai-summarize', { 'llm.data': { sender_name: ADA } }],
    ['after the author\'s', 'ai-prompt', { 'llm.system_prompt': 'Be short.', 'llm.prompt': `Who is ${ADA}?` }],
    ['before a question that has none', 'ai-prompt', { 'llm.prompt': `Who is ${ADA}?` }],
  ])('once, %s', async (_where, slug, input) => {
    const { read } = await ask(slug, input, '{"summary":"","key_points":[]}');
    expect(times(read)).toBe(1);
    expect((JSON.parse(read) as LLMMessage[]).map(({ role }) => role)).toEqual(['system', 'user']);
    expect(times(JSON.stringify((JSON.parse(read) as LLMMessage[])[0]))).toBe(1);
  });

  it('nothing where it reads none: the request is the one it always was', async () => {
    const input = { 'llm.data': { sender_name: 'Somebody else' }, 'llm.focus': 'Who wrote' };
    const says = '{"summary":"","key_points":[]}';
    expect((await ask('ai-summarize', input, says)).read).toBe((await ask('ai-summarize', input, says, {}, false)).read);
  });

  it('the greeting it is told of is put back: the first name alone', async () => {
    // Told nothing of it, five letters of fifteen began "Hi Ada Lindqvist," (a real AI, 2026-12-25).
    const { result } = await ask('ai-generate', { 'llm.data': { customer: ADA }, 'llm.template_type': 'letter' }, (read) =>
      JSON.stringify({ content: `Hi ${/pii\.PersonN(?:\.\w+)/u.exec(read)?.[0].replace('N', '1')},\nshall we call pii.Person1?` }));
    expect(result).toEqual({ content: `Hi Ada,\nshall we call ${ADA}?` });
  });

  it('of one that an earlier step gave too', async () => {
    const store = createPiiLedgerStore();
    const data = aliasFields(store.create().ledger, { sender: 'Jonas Weber' }, [{ path: 'sender', kind: 'name' }]);
    expect(times((await ask('ai-prompt', { 'llm.prompt': JSON.stringify(data) }, 'Yes', { piiShield: { ledger: store.fork } })).read)).toBe(1);
  });
});

describe('what comes back', () => {
  it.each([
    ['an object', '{"pii.Person1":{"says":"pii.Person1"}}', { [ADA]: { says: ADA } }],
    ['a fenced list', '```json\n[{"who":"pii.Person1"}]\n```', [{ who: ADA }]],
    ['a fenced object', '```json\n{"who":"pii.Person1"}\n```', { who: ADA }],
    ['words where JSON was asked for', 'pii.Person1 wrote.', `${ADA} wrote.`],
  ])('%s', async (_what, says, expected) => {
    const { result } = await ask('ai-prompt', { 'llm.prompt': `Who? ${ADA}`, 'llm.output_format': 'json' }, says);
    expect(result).toEqual(expected);
  });

  it('⛔ a code the model made up is a gap to fill in, as in a template: the owner read "The pii.Org1 Team"', async () => {
    const { result } = await ask('ai-prompt', { 'llm.prompt': `Write to ${ADA}.` },
      'Dear pii.Person1, dear cap_pii.Person1, please pay [pii.Org1] by Friday (pii.Phone4.us, m7@d9.invalid).\nKind regards, The pii.Org1.pdf Team');
    expect(result).toBe(`Dear ${ADA}, dear ${ADA}, please pay [company] by Friday ([phone number], [email address]).\nKind regards, The [company].pdf Team`);
    const { result: list } = await ask('ai-generate', { 'llm.data': `To ${ADA}`, 'llm.template_type': 'letter' }, '{"content":"Hi pii.Person1.firstname, from pii.Person9.firstname"}');
    expect(list).toEqual({ content: 'Hi Ada, from [name]' });
  });

  it('one somebody has stays, in capitals too, as does a text about codes where nobody is hidden', async () => {
    const { result } = await ask('ai-prompt', { 'llm.prompt': `Shout at ${ADA}.` }, 'HEY PII.PERSON1 AND pii.person1, PII.PERSON2 IS LATE');
    expect(result).toBe(`HEY ${ADA} AND ${ADA}, [name] IS LATE`);
    const { result: manual } = await ask('ai-prompt', { 'llm.prompt': 'What is a customer in the manual?' }, 'It says pii.Person1.');
    expect(manual).toBe('It says pii.Person1.');
  });

  it('a list\'s rows come back exactly as they went in, each with its answer', async () => {
    const at = new Date(0);
    const rows = [
      { mail: ADDRESS, by: ADA, note: 'call m2 about pii.Person9', at },
      { mail: 'ada.lindqvist@nordwerk.example', by: ADA.toUpperCase(), note: '', at },
    ];
    const { result, read } = await ask('ai-summarize', { 'llm.data': rows, 'llm.id_field': 'mail' }, (sent) => {
      const ids = [...sent.matchAll(/\\"mail\\":\s?\\"([^"\\]+)/gu)].map(([, id]) => id);
      return JSON.stringify(ids.map((mail) => ({ mail, summary: `${mail} by pii.Person1`, key_points: [] })));
    });
    expect(read).not.toMatch(/lindqvist|nordwerk/iu);
    expect(result).toEqual(rows.map((row) => ({ ...row, summary: `${row.mail} by ${ADA}`, key_points: [] })));
    expect((result as Array<{ at: Date }>)[0]!.at).toBe(at);
  });
});

describe('the run the step is in', () => {
  it('a person an earlier step hid keeps that stand-in, which its own step puts back', async () => {
    const store = createPiiLedgerStore();
    const data = aliasFields(store.create().ledger, { sender: 'Jonas Weber' }, [{ path: 'sender', kind: 'name' }]);
    const { result, read } = await ask('ai-prompt', { 'llm.prompt': `Did Jonas Weber write, or ${ADA}? ${JSON.stringify(data)}` },
      'pii.Person1 did, pii.Person2 did not.', { piiShield: { ledger: store.fork } });
    expect(read).toContain('Did pii.Person1 write, or pii.Person2?');
    expect(result).toBe(`pii.Person1 did, ${ADA} did not.`);
    expect(store.restoreAll(result)).toBe(`Jonas Weber did, ${ADA} did not.`);
  });

  it('a part of a name in the step\'s own words is told apart in the data', async () => {
    const { result, read } = await ask('ai-summarize', { 'llm.data': [{ sender_name: ADA }], 'llm.focus': 'Only what Ms Lindqvist wrote' },
      JSON.stringify({ summary: 'pii.Person1.lindqvist wrote.', key_points: [] }), { piiShield: { own: { step: { 'llm.focus': 'Only what Ms Lindqvist wrote' } } } });
    expect(read).toContain('pii.Person1.lindqvist');
    expect(result).toEqual({ summary: `${ADA} wrote.`, key_points: [] });
  });
});

describe('when nothing is sent, or nothing hidden', () => {
  it('a server that cannot read its contacts sends nothing', async () => {
    const sent = vi.fn(() => 'no');
    await expect(ask('ai-prompt', { 'llm.prompt': `Who is ${ADA}?` }, sent, { known: () => contacts(true) })).rejects.toBeInstanceOf(PiiKnownValuesUnavailableError);
    expect(sent).not.toHaveBeenCalled();
  });

  it('a call that hides on its own, or with the owner\'s setting off: only the fields the step declares', async () => {
    const { result, read } = await ask('ai-summarize', {
      'llm.data': { sender: 'Jonas Weber', body: `For ${ADA}` }, 'llm.focus': `What ${ADA} needs`, 'llm.pii_fields': { sender: 'name' },
    }, JSON.stringify({ summary: `pii.Person1 wrote to ${ADA}.`, key_points: [] }), {}, false);
    expect(read).toContain(`What ${ADA} needs`);
    expect(read).toContain(`For ${ADA}`);
    expect(read).not.toContain('Jonas Weber');
    expect(read).not.toContain('Each code stands for');
    expect(result).toEqual({ summary: `Jonas Weber wrote to ${ADA}.`, key_points: [] });
  });
});
