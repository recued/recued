/** D-219 item 2b — the owner's request, made safe to hand an authoring model.
 *
 *  Recued aliases user content on both its existing LLM boundaries. Drafting a
 *  recipe is a third, and these pin that it behaves like the other two — plus
 *  the two places it must NOT, both of which are inversions of a sibling.
 */

import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { piiEgress } from '@recued/gateway';

import { aliasCasePromptForAuthoring, type CaseDraftEgressDeps } from '../execution-case-draft-egress.js';
import { createChatPiiSlotOrderingSeeder } from '../chat-pii-slot-ordering.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const PROMPT = 'email Delphine Rowntree the quarterly report';

const deps = (over: Partial<CaseDraftEgressDeps> = {}): CaseDraftEgressDeps => ({
  candidates: async () => [{ value: 'Delphine Rowntree', kind: 'name' }],
  ledgers: piiEgress.createSessionLedgerStore(),
  ...over,
});

describe('D-219 — the request reaches the authoring model aliased', () => {
  it('replaces a name the session attested, and says it aliased', async () => {
    const result = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: PROMPT },
    );
    expect(result.aliased).toBe(true);
    // ⛔ The real name is gone…
    expect(result.prompt).not.toMatch(/delphine|rowntree/iu);
    // …and something stands in its place, so this cannot pass against a build
    // that simply emptied the string.
    expect(result.prompt).toMatch(/pii\./u);
    // The INTENT survives, which is the whole point — the model needs it.
    expect(result.prompt).toContain('quarterly report');
  });

  it('🔑 leaves an alias where a VARIABLE belongs', async () => {
    // Not incidental. A model reading `email pii.Person1 the quarterly report`
    // has been handed the strongest possible cue that the recipient is a
    // PARAMETER — which is exactly the `{{config.*}}` variable it should
    // declare. Privacy and recipe quality point the same way here.
    const result = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: PROMPT },
    );
    expect(result.prompt.startsWith('email pii.')).toBe(true);
  });

  it('reads the session\'s OWN rows', async () => {
    // ⚠ X1 governs the PII layer reading OTHER sessions. The ledger, the
    // values and the text are all one session here, which is the same
    // own-session read the slot-ordering seeder already performs.
    const candidates = vi.fn(async (_session_id: string) => []);
    await aliasCasePromptForAuthoring(deps({ candidates }), { session_id: 's-target', prompt: PROMPT });
    expect(candidates.mock.calls).toEqual([['s-target']]);
  });

  it('seeds the numbering so an alias means the same person as in the transcript', async () => {
    const seedSlotOrdering = vi.fn(
      async (_ledger: unknown, _session_id: string) => {},
    );
    await aliasCasePromptForAuthoring(
      deps({ seedSlotOrdering }), { session_id: 's1', prompt: PROMPT },
    );
    expect(seedSlotOrdering).toHaveBeenCalledTimes(1);
    expect(seedSlotOrdering.mock.calls[0]![1]).toBe('s1');
  });
});

describe('D-219 — a chat that used a tool, as the server keeps it', () => {
  it('sends its request, with the name only the tool\'s answer knew masked', async () => {
    // Every learned job has tool calls. From 2026-09-04 to 2026-12-25 a chat with one counted as not
    // read whole, so no request was ever sent, and each draft was written without it.
    const db = new Database(':memory:');
    try {
      ensureChatSchema(db);
      const store = createChatStore(db);
      store.createSession({ id: 's1', now: 1 });
      const row = {
        session_id: 's1', turn_id: 't1', target_server: 'self' as const,
        picker_at_send: {
          display_name: 'Self', signature: { server_kind: 'recued' as const, version: '1', instance_id: 'draft' },
        },
        model_used: { provider: 'test', model_id: 'test/model' },
        execution_source: {
          channel: 'chat' as const, actor: 'user_self' as const, chat_session_id: 's1', user_id: 'local',
        },
      };
      await store.appendMessage({ ...row, id: 'ask', role: 'user', content: PROMPT, ts: 10 });
      const call = await store.toolCalls!.start({
        ...row, id: 'call', role: 'tool', tool_name: 'contact.search', content: 'contact.search', ts: 11,
      });
      await store.appendMessage({
        ...row, id: `${call}:result`, role: 'tool', content: 'contact.search: Delphine Rowntree', ts: 12,
        tool_call_settlements: [{ message_id: call, state: 'succeeded' }],
        retained_alias_candidates: [{ value: 'Delphine Rowntree', kind: 'name' }],
      });
      await store.finalizeMessageSource!({ session_id: 's1', message_id: 'ask', candidates: [] });
      expect(await aliasCasePromptForAuthoring(
        deps({ candidates: store.readAliasCandidates!, seedSlotOrdering: createChatPiiSlotOrderingSeeder({ store }) }),
        { session_id: 's1', prompt: PROMPT },
      )).toEqual({ prompt: 'email pii.Person1 the quarterly report', aliased: true });
    } finally { db.close(); }
  });
});

describe('D-219 — the two inversions', () => {
  it('⛔ FAILS CLOSED when the chat could not be read whole — never the raw text', async () => {
    // ⛔⛔ THE INVERSION. `createChatPiiSlotOrderingSeeder` fails OPEN by
    // design: an unseeded ledger degrades legibility and gates no leak. Here
    // the values ARE the protection, so "we could not tell which spans are
    // personal" must never resolve to "send it anyway". A gap (undefined) is
    // such a case too: the aliaser finds no name by itself, so one it was not
    // given would go out as it is, reported as `aliased: true`.
    for (const candidates of [
      async () => { throw new Error('vault locked'); },
      async () => { throw new Error('store gone'); },
      async () => undefined,
    ]) {
      const result = await aliasCasePromptForAuthoring(
        deps({ candidates }),
        { session_id: 's1', prompt: PROMPT },
      );
      expect(result.aliased).toBe(false);
      expect(result.prompt).toBe('');
      expect(result.prompt).not.toMatch(/delphine|rowntree/iu);
    }
    // The permitting witness: a WORKING read still yields the text, so this
    // cannot pass against a build that returns nothing unconditionally.
    const ok = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: PROMPT },
    );
    expect(ok.aliased).toBe(true);
    expect(ok.prompt.length).toBeGreaterThan(0);
  });

  it('⛔ never restores — the draft must not carry a real value back', async () => {
    // The chat path restores aliases before anything durable sees them. Here
    // that is the defect: a restored draft bakes a real address into a recipe
    // the owner then SAVES. The module has no restore path at all, which is the
    // structural version of this claim — asserted on the returned text, which
    // is the only thing that leaves.
    const result = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: PROMPT },
    );
    expect(result.prompt).not.toContain('Delphine');
    // …and asking twice does not resolve it either.
    const again = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: result.prompt },
    );
    expect(again.prompt).not.toMatch(/delphine|rowntree/iu);
  });

  it('an empty request is aliased-by-vacuity, not a failure', async () => {
    const result = await aliasCasePromptForAuthoring(
      deps(), { session_id: 's1', prompt: '   ' },
    );
    expect(result).toEqual({ prompt: '', aliased: true });
  });
});
