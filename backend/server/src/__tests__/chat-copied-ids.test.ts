import { describe, expect, it } from 'vitest';
import type { AIOutput, ChatDispatchResult, InternalToolRegistry, ToolEntry } from '@recued/contracts';

import { withCopiedIds } from '../chat-copied-ids.js';
import { runChatTurn } from '../chat-turn-executor.js';
import { mailEvidenceMetadata } from '../mail-evidence.js';

// Live, 2026-12-26: a goal's page said "your reply sent at 9:19" over an address that had lost two letters of the email's id.
const REPLY = '5689bff2626c8eab0e40cb9af7457221'; const LOST = '5689b2626c8eab0e40cb9af7457221';
const OTHER = '3b854bd6243b0660c3b081d8f6216531'; const FILE = 'e3b0c44298fc1c149afbf4c8996fb924';
const link = (hex: string): string => `[your reply sent at 9:19](${mailEvidenceMetadata('shop', `mail:${hex}`, undefined).source_url})`;
const read = (...hexes: string[]): string => JSON.stringify(hexes.map((hex) => ({ record_id: `mail:${hex}`, ...mailEvidenceMetadata('shop', `mail:${hex}`, undefined) })));

describe('2026-12-26 — an id a model copied wrong is put right', () => {
  it.each<[string, string, string]>([
    ['letters lost', LOST, REPLY], ['a letter too many', `${REPLY.slice(0, 9)}0${REPLY.slice(9)}`, REPLY],
    ['two letters the wrong way round', `${REPLY.slice(0, 3)}b9${REPLY.slice(5)}`, REPLY], ['three letters lost', REPLY.slice(3), REPLY],
    ['as it was given', REPLY, REPLY], ['⛔ four letters lost: it may be anything', REPLY.slice(4), REPLY.slice(4)], ['⛔ an id nobody gave it', FILE, FILE],
  ])('%s', (_name, wrote, right) => { expect(withCopiedIds(link(wrote), read(OTHER, REPLY))).toBe(link(right)); });

  it('in an address, in an id of its own, in a file\'s and in a source\'s', () => {
    const given = `${read(REPLY)} {"file_ref":"file:${FILE}","source_ref":"#source/src_${FILE.slice(0, 24)}"}`;
    expect(withCopiedIds(`mail:${LOST} file%3A${FILE.slice(1)} [lease](#source/src_${FILE.slice(0, 23)})`, given))
      .toBe(`mail:${REPLY} file%3A${FILE} [lease](#source/src_${FILE.slice(0, 24)})`);
    expect(withCopiedIds(`file:${LOST}`, given)).toBe(`file:${LOST}`);
  });

  it('goes by what was read before what a page says, which may have been written wrong before', () => {
    const page = (hex: string): string => JSON.stringify({ text: `Tom was told: ${link(hex)}.` }); const changed = `${REPLY.slice(0, 4)}00${REPLY.slice(6)}`;
    for (const wrong of [LOST, changed]) {
      expect(withCopiedIds(link(wrong), `${page(wrong)}${read(OTHER, REPLY)}`)).toBe(link(REPLY));
      // A page the turn read alone is all it has: a link stays as it is there, and one copied wrong from it is put right.
      expect(withCopiedIds(link(wrong), page(wrong))).toBe(link(wrong));
      expect(withCopiedIds(link(wrong), page(REPLY))).toBe(link(REPLY));
    }
    // One that lost letters there is nobody's id, and no other is made into it.
    expect(withCopiedIds(link(REPLY), page(LOST))).toBe(link(REPLY));
  });

  it('⛔ leaves an id alone that is as near to two', () => {
    const near = [`${REPLY.slice(0, 31)}2`, `${REPLY.slice(0, 31)}3`];
    expect(withCopiedIds(link(REPLY), read(...near))).toBe(link(REPLY));
  });

  it('⛔ leaves a calendar\'s ids alone: the next day\'s is another event', () => {
    const text = '[Standup](#data/calendar/record/work/cal%3Awork%3Aabc_20261224T090000Z)';
    expect(withCopiedIds(text, 'cal:work:abc_20261231T090000Z')).toBe(text);
  });

  it('wherever it stands in what a model wrote, which is the same object where nothing was wrong', () => {
    const wrote: AIOutput = { response: `See ${link(LOST)}.`, events: [], tool_calls: [{ tool: 'mail.read', args: { of: [{ record_id: `mail:${LOST}` }], limit: 2, all: null } }] };
    expect(withCopiedIds(wrote, read(REPLY))).toEqual({ response: `See ${link(REPLY)}.`, events: [], tool_calls: [{ tool: 'mail.read', args: { of: [{ record_id: `mail:${REPLY}` }], limit: 2, all: null } }] });
    expect(withCopiedIds(wrote, read(OTHER))).toBe(wrote);
  });
});

describe('2026-12-26 — in a turn', () => {
  const entry = (name: string, classification: 'read' | 'write'): ToolEntry => ({ name, tier: 2, description: name, arg_schema: {}, topic_tags: ['mail'], classification, risk_tier: classification, concurrency_safe: classification === 'read' });
  const TOOLS = [entry('mail.search', 'read'), entry('keep-page', 'write')];
  const registry: InternalToolRegistry = { list: () => TOOLS, listByTier: () => TOOLS, getByName: (name) => TOOLS.find((tool) => tool.name === name) ?? null, dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };

  it('what it does and what it answers have the id of the email it read', async () => {
    const outputs: AIOutput[] = [
      { response: '', events: [], tool_calls: [{ tool: 'mail.search', args: { query: 'Tom' } }] },
      { response: '', events: [], tool_calls: [{ tool: 'keep-page', args: { text: `Tom was told: ${link(LOST)}.` } }] },
      { response: `I told Tom: ${link(LOST)}.`, events: [], tool_calls: [] },
    ];
    const kept: unknown[] = [];
    const result = await runChatTurn({
      session_id: 's1', turn_id: 't1', picker_target: 'self', dispatch_peer_name: null, available_tools: TOOLS.map((tool) => ({ recipe_slug: tool.name, args_schema: {} })),
      content: { chat_tail: [], user_message: 'What did we tell Tom? Keep a page of it.' }, correction_context: [], model_layer: 'byok',
    } as never, {
      registry, emit: () => {}, now: () => 0, executeAiCall: async () => ({ body: outputs.length > 1 ? outputs.shift()! : outputs[0]! }),
      dispatchTool: async ({ tool_name, arg_values }: { tool_name: string; arg_values: unknown }): Promise<ChatDispatchResult> => {
        if (tool_name === 'keep-page') { kept.push(arg_values); return { ok: true, result: { kept: true } }; }
        return { ok: true, result: { hits: JSON.parse(read(OTHER, REPLY)) as unknown } };
      },
    } as never);
    expect(kept).toEqual([{ text: `Tom was told: ${link(REPLY)}.` }]);
    expect(result.assistant_content).toContain(link(REPLY));
  });
});
