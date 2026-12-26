/** D-410 §15.5 (2026-12-17; the owner kept D-336, "Name only") — the line a messenger's ask carries: how many more of its
 *  kind wait in Approvals, in words, with no address and no id. */
import type { AiAutomationAskKind } from '@recued/contracts';
import type { PendingAsk } from '@recued/notification';
import { describe, expect, it } from 'vitest';
import { aiAutomationAskKindLineWords, composeAskKindLine, createAskKindLine } from '../ask-kind-line.js';

const REPLY: AiAutomationAskKind = { key: '["dsh_desk","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' };
const TASK: AiAutomationAskKind = { key: '["dsh_desk","tool:work.create","routine"]', words: 'Create a task, in Routine cases, by Front desk' };
const ask = (ask_id: string, status: PendingAsk['status'] = 'open'): PendingAsk => ({ ask_id, status } as PendingAsk);
// a9 is of the reply's kind too, but answered: no longer one that waits.
const KINDS: Record<string, AiAutomationAskKind | undefined> = { a1: REPLY, a2: REPLY, a3: REPLY, a9: REPLY, t1: TASK, plain: undefined };

const lineFor = (asks: readonly PendingAsk[]) => createAskKindLine({
  waitingAsks: async () => asks,
  kindOf: async (each) => (KINDS[each.ask_id] !== undefined ? { kind: KINDS[each.ask_id]! } : null),
});

describe('D-410 §15.5 — the line a messenger\'s ask carries when more of its kind wait', () => {
  it('counts the others of its kind still open, in words: "wait" for many, "waits" for one', async () => {
    const line = lineFor([ask('a1'), ask('a2'), ask('a3'), ask('t1'), ask('plain'), ask('a9', 'answered')]);
    expect(await line('a1')).toBe('2 more like this wait in Approvals.');
    expect(await line('a3')).toBe('2 more like this wait in Approvals.');
    expect(await lineFor([ask('a1'), ask('a2')])('a2')).toBe('1 more like this waits in Approvals.');
    expect(aiAutomationAskKindLineWords(1)).toBe('1 more like this waits in Approvals.');
    expect(aiAutomationAskKindLineWords(3)).toBe('3 more like this wait in Approvals.');
    // One of another kind, alone of it, or an ask of no kind: no line.
    expect(await line('t1')).toBeUndefined();
    expect(await line('plain')).toBeUndefined();
    expect(await lineFor([ask('a1')])('a1')).toBeUndefined();
    // An ask no longer open, or never stored: none.
    expect(await line('a9')).toBeUndefined();
    expect(await line('nope')).toBeUndefined();
  });

  it('names the page and nothing else: no address, no id, no kind\'s key', async () => {
    const line = (await lineFor([ask('a1'), ask('a2'), ask('a3')])('a1'))!;
    for (const leak of ['http', '://', '#', '/', 'dsh_desk', 'reply', 'routine', REPLY.key, encodeURIComponent(REPLY.key)]) {
      expect(line, leak).not.toContain(leak);
    }
    expect(line).toMatch(/^\d+ more like this waits? in Approvals\.$/u);
  });

  it('as the server composes it: nothing to read, no line', () => {
    const askDeps = { getCheckpoint: async () => null, caseOf: () => null };
    expect(composeAskKindLine({ block: undefined, askDeps, heldCallOf: () => undefined })).toBeUndefined();
    expect(composeAskKindLine({ block: { listOpenAsks: async () => [] }, askDeps: undefined, heldCallOf: () => undefined }))
      .toBeUndefined();
  });
});
