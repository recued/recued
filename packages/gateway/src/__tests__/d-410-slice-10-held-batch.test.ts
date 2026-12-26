/** D-410 slice 10, part 3, step 3b — a batch an AI automation held past its limits (§17.1), answered Release or Hold, in
 *  its own words. Release lets every call go, as an Approve of each. Hold lets none go: the host gives each call an
 *  approval of its own, with no notice of its own (the owner's ruling, 2026-12-08: "Each waits for you"). ⛔ Never a Deny
 *  of each, which is what an answer the gathered handler did not know became.
 *
 *  Each held batch is paired with the same calls gathered as a round's are, so what a held batch says, offers and does
 *  is its own, and not every gathered approval's. */
import { describe, expect, it, vi } from 'vitest';
import {
  aiAutomationAskRows, chainRecipeKeyHash, decideInsideAiAutomation, type Checkpoint, type ExecutionSource, type KindGrantOffer,
} from '@recued/contracts';
import type { Answer } from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';

import {
  HELD_BATCH_HOLD_WORDS,
  HELD_BATCH_WHY,
  PREFLIGHT_GATHERED_HANDLER_KIND,
  PREFLIGHT_HANDLER_KIND,
  buildGatheredPreflightAsk,
  buildPreflightAsk,
  createGatheredPreflightAnswerHandler,
  isHeldBatchAsk,
  raisePreflightAsk,
  registerPreflightHandler,
  type GatheredHoldAsk,
  type PreflightNotifier,
  type PreflightResumer,
} from '../preflight-reconciliation.js';

/** The automation's case `n`, as its turns call. */
const source = (n: number) => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'd410-desk',
  ai_automation: { automation_id: 'dsh_1', case_id: `case_${String(n)}`, incident_rank: 'normal', grid: { preset: 'balanced' } },
}) as unknown as ExecutionSource;
const WHY = aiAutomationAskRows(decideInsideAiAutomation({
  automationId: 'dsh_1', grid: { preset: 'balanced' }, incident: 'normal', action: 4, actionBecause: 'Reply',
  term: 'reply', send: { isReply: true, reachLimited: true }, rehearsal: true,
}), { inCase: true });
const NAMES = { automation: 'Front desk', case_chat: 'Quick question' };
/** "Allow in this chat", as a chat's held write offers it: shown on a round's gathered approval, never on a held batch. */
const KIND: KindGrantOffer = {
  channel: 'chat', actor: 'user_self', channel_session_id: 'chat:chat-a', ingredient_slug: 'recued:tier1',
  operation_id: 'case.reply', risk_tier: 'write', name: 'Reply to an email', ttl_ms: 3_600_000, max_uses: 100,
};
/** A trigger's pre-approval and a learned rule, as the D-177 and D-409 asks offer them (`d-177-n15-9-gathered-ask`,
 *  `d-409-ai-writes-ask`). With "Allow in this chat", every answer that stands. */
const TRIGGER_OFFER = {
  trigger: { kind: 'prompt_schedule', schedule_id: 'sched-1' }, recipe_id: 'send-composed-mail',
  recipe_sha256: 'a'.repeat(64), op: 'mail-send',
};
const LEARNED = {
  key_hash: chainRecipeKeyHash({ recipe_id: 'answer-customers', started: 'reactive' }),
  recipe: { recipe_id: 'answer-customers', started: 'reactive' as const },
  signature_hashes: ['b'.repeat(64)], per_address: true as const,
};
const STANDING = { kind_grant: KIND, trigger_preapproval: TRIGGER_OFFER, chain_rule_offer: LEARNED };
const BODIES = ['We open 9 to 1 on Saturdays.', 'Your order ships on Monday.', 'Yes, we deliver to Galway.'];
/** A reply the automation held past its limits in case `n`, as its hold kept it. */
const reply = (n: number, extra: Record<string, unknown> = {}): GatheredHoldAsk => {
  const body = BODIES[n - 1] ?? `Reply ${String(n)}`;
  const args = { body, to: `guest${String(n)}@shop.example`, answers: { slug: 'work', record_id: `mail:${String(n)}` } };
  return {
    checkpoint: {
      checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`, step_state: {}, created_at: n,
      raw_op: { tier1_tool: 'case.reply', op_id: 'case.reply', catalog_slug: 'recued:tier1', operation: 'case.reply',
        connection_name: '', op_args: args, risk_tier: 'write', execution_source: source(n) },
      preflight_context: {
        tool_slug: 'case.reply', risk_tier: 'write', ai_automation_rows: WHY,
        ai_automation_names: { ...NAMES, case_chat: `Case ${String(n)}` },
        held_details: [
          { label: 'Reply', value: body, ai_written: true },
          { label: 'To', value: `guest${String(n)}@shop.example` },
        ],
        ...extra,
      },
    } as unknown as Checkpoint,
    context: { raw_op: { op_id: 'case.reply' }, tool_slug: 'case.reply', risk_tier: 'write' },
    item: { summary: 'case.reply', args_preview: args },
  };
};
const three = (extra: Record<string, unknown> = {}) => [1, 2, 3].map((n) => reply(n, extra));
/** An ask's message, as the app shows it and, in `plain`, as a message channel sends it. */
interface Shown { readonly title: string; readonly text: string; readonly plain?: { readonly title: string; readonly text: string } }

describe('D-410 slice 10, part 3 — a held batch is asked Release or Hold, in its own words', () => {
  it('its answers are Release and Hold; the same calls gathered from a round are asked Approve, "Allow in this chat" or '
    + 'Deny', () => {
    const held = buildGatheredPreflightAsk(three(STANDING), { held: true });
    const round = buildGatheredPreflightAsk(three({ kind_grant: KIND }));
    expect(held.options).toEqual([{ id: 'release', label: 'Release' }, { id: 'hold', label: 'Hold' }]);
    expect(round.options.map((option) => option.id)).toEqual(['approve', 'allow_kind', 'deny']);
  });

  it('control: each answer that stands reads back, so one call\'s own ask offers it', () => {
    const own = (extra: Record<string, unknown>) => {
      const only = reply(1, extra);
      return buildPreflightAsk({ checkpoint: only.checkpoint, context: only.context }).options.map((option) => option.id);
    };
    expect(own(STANDING)).toEqual(['approve', 'allow_learned', 'allow_trigger', 'deny']);
    expect(own({ kind_grant: KIND })).toEqual(['approve', 'allow_kind', 'deny']);
  });

  it('says the automation wants them past its limits, why they waited and what Hold does, and asks Release or hold, '
    + 'in the app and in a message', () => {
    // Every answer that stands is on each call, and none of its words is said: one answer about several grants nothing.
    const { message } = buildGatheredPreflightAsk(three(STANDING), { held: true }) as unknown as { message: Shown };
    const list = [
      '  1. body: We open 9 to 1 on Saturdays. · to: guest1@shop.example · answers.record_id: mail:1',
      '  2. body: Your order ships on Monday. · to: guest2@shop.example · answers.record_id: mail:2',
      '  3. body: Yes, we deliver to Galway. · to: guest3@shop.example · answers.record_id: mail:3',
    ];
    // 2026-12-16 (D-342) — each detail by the name the app's card gives it.
    const plainList = [1, 2, 3].map((n) => `  ${String(n)}. Message: ${BODIES[n - 1]!} · To: guest${String(n)}@shop.example`
      + ` · Answers: · Slug: work · Record id: mail:${String(n)}`);
    expect(message.title).toBe('Release or hold: Reply to an email, 3 actions');
    expect(message.text).toBe([
      'Your AI automation “Front desk” wants to reply to an email 3 times, past its limits.',
      'Write actions change data outside Recued, so Recued held them for you.',
      'Technical: tool case.reply.',
      '',
      '  All 3 share: answers.slug: work',
      ...list,
      '',
      HELD_BATCH_WHY,
      '',
      HELD_BATCH_HOLD_WORDS,
      '',
      'Release all 3, or hold them?',
    ].join('\n'));
    expect(message.plain).toEqual({
      title: 'Release or hold: Reply to an email, 3 times',
      text: [
        'Your AI automation “Front desk” wants to reply to an email, 3 times:',
        ...plainList,
        '',
        'These change data outside Recued, so they wait for your yes.',
        '',
        HELD_BATCH_WHY,
        '',
        HELD_BATCH_HOLD_WORDS,
        '',
        'Release all 3, or hold them?',
      ].join('\n'),
    });
    expect(HELD_BATCH_WHY).toBe('Each came after the automation had done as much on its own as its limits allow, so '
      + 'Recued kept them to ask you once.');
    expect(HELD_BATCH_HOLD_WORDS).toBe('Hold keeps each one waiting for you in Approvals and in its case, with no notice '
      + 'of its own.');
  });

  it('past the calls it shows, it says its answer covers every one; a round\'s says approving does', () => {
    const thirteen = Array.from({ length: 13 }, (_, i) => reply(i + 1));
    const heldText = (buildGatheredPreflightAsk(thirteen, { held: true }) as unknown as { message: Shown }).message.text;
    const roundText = (buildGatheredPreflightAsk(thirteen) as unknown as { message: Shown }).message.text;
    expect(heldText).toContain('\n  …and 1 more (your answer covers all 13)\n');
    expect(heldText).not.toContain('approving');
    expect(roundText).toContain('\n  …and 1 more (approving covers all 13)\n');
  });

  it('control: the same calls gathered from a round say they came from one chat turn and ask Approve', () => {
    const { message } = buildGatheredPreflightAsk(three()) as unknown as { message: Shown };
    expect(message.title).toBe('Approve: Reply to an email, 3 actions');
    expect(message.text.split('\n')[0]).toBe('Your AI automation “Front desk” wants to reply to an email 3 times, all from '
      + 'this chat turn.');
    expect(message.text.endsWith('\n\nApprove all 3?')).toBe(true);
    expect(message.text).not.toContain(HELD_BATCH_WHY);
    expect(message.plain?.title).toBe('Approve: Reply to an email, 3 times');
    expect(message.plain?.text.endsWith('\n\nApprove all 3?')).toBe(true);
  });

  it('marked on its payload as a held batch, which a round\'s gathered approval and a call\'s own are not', () => {
    const held = buildGatheredPreflightAsk(three(), { held: true });
    const round = buildGatheredPreflightAsk(three());
    const own = buildPreflightAsk({ checkpoint: reply(1).checkpoint, context: reply(1).context });
    const asAsk = (ask: typeof held) => ({ handler_kind: ask.handler.kind, handler_payload: ask.handler.payload });
    expect(held.handler.kind).toBe(PREFLIGHT_GATHERED_HANDLER_KIND);
    expect(isHeldBatchAsk(asAsk(held))).toBe(true);
    expect(isHeldBatchAsk(asAsk(round))).toBe(false);
    expect(isHeldBatchAsk(asAsk(own))).toBe(false);
    // The members' own answers are kept whole, for Release and for Hold.
    expect(held.handler.payload.members).toEqual(round.handler.payload.members);
  });

  it('one call alone is that call\'s own ask, with Approve and Deny: all Hold would leave of it', () => {
    const only = reply(1);
    expect(buildGatheredPreflightAsk([only], { held: true }))
      .toEqual(buildPreflightAsk({ checkpoint: only.checkpoint, context: only.context }));
  });
});

describe('D-410 slice 10, part 3 — Release and Hold, answered', () => {
  const run = async (option: string, opts: { held?: boolean; holdEach?: (members: ReadonlyArray<Record<string, unknown>>) => Promise<void> } = {}) => {
    const members = three();
    const byId = new Map(members.map((m) => [m.checkpoint.checkpoint_id, m.checkpoint]));
    const store = {
      get: vi.fn(async (id: string) => byId.get(id) ?? null),
      delete: vi.fn(async (id: string) => { byId.delete(id); }),
    } as unknown as CheckpointStore;
    const resumer = {
      resumeRun: vi.fn(async () => undefined),
      denyRun: vi.fn(async () => undefined),
    } as PreflightResumer & { resumeRun: ReturnType<typeof vi.fn>; denyRun: ReturnType<typeof vi.fn> };
    const handler = createGatheredPreflightAnswerHandler({
      checkpointStore: store, resumer, ...(opts.holdEach !== undefined ? { holdEach: opts.holdEach } : {}),
    });
    const ask = buildGatheredPreflightAsk(members, opts.held === false ? undefined : { held: true });
    const outcome = await Promise.resolve(handler(ask.handler.payload, { option, answered_at: 5 } as Answer))
      .then(() => 'ok', (e: Error) => e.message);
    return { resumer, outcome, left: [...byId.keys()], payload: ask.handler.payload };
  };

  it('Release approves each call, in order, and consumes each hold, as Approve does on a round\'s', async () => {
    const released = await run('release');
    expect(released.outcome).toBe('ok');
    expect(released.resumer.resumeRun.mock.calls.map(([cp]) => (cp as Checkpoint).run_id)).toEqual(['run-1', 'run-2', 'run-3']);
    expect(released.resumer.denyRun).not.toHaveBeenCalled();
    expect(released.left).toEqual([]);
    const approved = await run('approve', { held: false });
    expect(approved.resumer.resumeRun.mock.calls.map(([cp]) => (cp as Checkpoint).run_id)).toEqual(['run-1', 'run-2', 'run-3']);
  });

  it.each([['hold'], ['deny']])('%s on a held batch answers none of its calls: each goes to the host, and nothing is '
    + 'resumed, denied or consumed', async (option) => {
    const holdEach = vi.fn(async () => undefined);
    const { resumer, outcome, left, payload } = await run(option, { holdEach });
    expect(outcome).toBe('ok');
    expect(holdEach).toHaveBeenCalledTimes(1);
    expect(holdEach).toHaveBeenCalledWith(payload.members);
    expect(resumer.resumeRun).not.toHaveBeenCalled();
    expect(resumer.denyRun).not.toHaveBeenCalled();
    expect(left).toEqual(['cp-1', 'cp-2', 'cp-3']);
  });

  it('control: Deny on a round\'s gathered approval declines each, and reaches no host', async () => {
    const holdEach = vi.fn(async () => undefined);
    const { resumer } = await run('deny', { held: false, holdEach });
    expect(resumer.denyRun).toHaveBeenCalledTimes(3);
    expect(holdEach).not.toHaveBeenCalled();
  });

  it('with no host to give each call its own ask, Hold throws, so the block replays it; nothing is answered', async () => {
    const { resumer, outcome, left } = await run('hold');
    expect(outcome).toMatch(/no host/u);
    expect(resumer.resumeRun).not.toHaveBeenCalled();
    expect(resumer.denyRun).not.toHaveBeenCalled();
    expect(left).toEqual(['cp-1', 'cp-2', 'cp-3']);
  });

  it('registered, the gathered answer takes the host\'s Hold', async () => {
    const handlers = new Map<string, (payload: Record<string, unknown>, answer: Answer) => unknown>();
    const holdEach = vi.fn(async () => undefined);
    registerPreflightHandler({ registerAskHandler: (kind: string, fn: never) => { handlers.set(kind, fn); } } as never, {
      checkpointStore: { get: async () => null } as unknown as CheckpointStore, resumer: {} as PreflightResumer, holdEach,
    });
    const ask = buildGatheredPreflightAsk(three(), { held: true });
    await handlers.get(PREFLIGHT_GATHERED_HANDLER_KIND)!(ask.handler.payload, { option: 'hold', answered_at: 5 } as Answer);
    expect(holdEach).toHaveBeenCalledWith(ask.handler.payload.members);
  });
});

describe('D-410 slice 10, part 3 — a call\'s own ask, raised listed only', () => {
  const notifier = () => {
    const asked: unknown[][] = [];
    return {
      asked,
      notifier: { ask: vi.fn(async (...args: unknown[]) => { asked.push(args); return { ask_id: 'ask-1' }; }) } as unknown as PreflightNotifier,
    };
  };

  it('carries `listed_only` beside what its ask carries, and nothing new without it', async () => {
    const only = reply(1);
    const listed = notifier();
    await raisePreflightAsk(listed.notifier, { checkpoint: only.checkpoint, context: only.context }, { listed_only: true });
    expect(listed.asked[0]![1]).toEqual(buildPreflightAsk({ checkpoint: only.checkpoint, context: only.context }).options);
    expect(listed.asked[0]![2]).toMatchObject({ kind: PREFLIGHT_HANDLER_KIND });
    expect(listed.asked[0]![4]).toEqual({ listed_only: true });
    const reviewed = { ...only.checkpoint, resource_review: { kind: 'records', items: [] } } as unknown as Checkpoint;
    const both = notifier();
    await raisePreflightAsk(both.notifier, { checkpoint: reviewed, context: only.context }, { listed_only: true });
    expect(both.asked[0]![4]).toEqual({ resource_review: { kind: 'records', items: [] }, listed_only: true });
    const plain = notifier();
    await raisePreflightAsk(plain.notifier, { checkpoint: only.checkpoint, context: only.context });
    expect(plain.asked[0]).toHaveLength(3);
  });
});
