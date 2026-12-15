/** D-410 slice 12g, its second part, its third step — a comment's case's turn and its own tools (ruling 35): the turn is
 *  marked a comment's and offered its thread and its reply (with the owner's notes), never an email's reply, a lookup or
 *  a booking; the reply is a Reply to the public, declared whole, so it asks every time inside an automation, where an
 *  email's reply under the same cell, learned, goes on its own; and what one settles is one comment's answer. Each
 *  negative is paired with the positive beside it. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS, AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY,
  AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_TOOL_ENTRY, PUBLIC_REACH_WORDS, aiAutomationCommentReplySettles,
  aiAutomationCommentReplyTerms, aiAutomationOf, aiAutomationOnlyToolEntriesFor, aiAutomationReplyTerms, aiAutomationTurnBookingOf,
  aiAutomationTurnAdmitsCall, aiAutomationTurnSource, gridAdmission, isAiAutomationOnlyTool, opTermDeclarationIssues,
  opTermsVerdict, tier1CallTitle,
  type AdmissionDecision, type AiAutomationPlaybookId, type AiAutomationSourceContext, type DishAiAutomation, type ExecutionSource,
  type GridLearning,
} from '../index.js';

const SETTINGS = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' } as DishAiAutomation;
const ORDERS = 'recued-core/shopify.order.search';

const turn = (playbook?: AiAutomationPlaybookId, settings: DishAiAutomation = SETTINGS): ExecutionSource => aiAutomationTurnSource({
  dish_id: 'dsh_channel', recipe_id: 'answer-comments-youtube', settings, case_id: 'case_1', incident_rank: 'routine',
  ...(playbook !== undefined ? { playbook } : {}),
});
const offered = (source: ExecutionSource): string[] => aiAutomationOnlyToolEntriesFor(source).map((entry) => entry.name);

describe('D-410 slice 12g, its third step — a comment\'s case\'s turn and its own tools', () => {
  it('is marked a comment\'s, and offered its thread and its reply, with the owner\'s notes when it has some', () => {
    expect(aiAutomationOf(turn('comment'))).toMatchObject({ comment: true, case_id: 'case_1', automation_id: 'dsh_channel' });
    expect(offered(turn('comment'))).toEqual([AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL]);
    const noted = { ...SETTINGS, knowledge: { memory_ids: ['note-hours'] } } as DishAiAutomation;
    expect(offered(turn('comment', noted))).toEqual([AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL, 'case.notes']);
  });

  it('is never offered an email\'s reply or a lookup, which an email\'s turn under the same settings is', () => {
    const wide = { ...SETTINGS, reach: { lookups: [ORDERS] } } as DishAiAutomation;
    expect(offered(turn('support', wide))).toEqual(['case.reply', 'case.lookup']);
    expect(offered(turn('comment', wide))).toEqual([AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL]);
    // A dish whose saved settings pick booking: its booking turn carries the app, a comment's never does (a peer's
    // finding, 2026-12-14: the turn was offered no free times, yet carried the app they are read through).
    const booking = { ...SETTINGS, playbook: 'booking', booking: { app: 'calcom', event_type: '7' } } as DishAiAutomation;
    expect(aiAutomationTurnBookingOf(turn('booking', booking))).toEqual({ app: 'calcom', event_type: '7' });
    expect(aiAutomationTurnBookingOf(turn('comment', booking))).toBeUndefined();
    expect(offered(turn('comment', booking))).toEqual([AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL]);
    // An email's turn, whatever its playbook: unmarked, and never the comment's tools.
    for (const playbook of [undefined, 'support', 'sales', 'booking'] as const) {
      expect(aiAutomationOf(turn(playbook)), String(playbook)).not.toHaveProperty('comment');
      expect(offered(turn(playbook)), String(playbook)).not.toContain(AI_AUTOMATION_COMMENT_REPLY_TOOL);
      expect(offered(turn(playbook)), String(playbook)).toContain('case.reply');
    }
  });

  it('both are an automation\'s own tools, which its turn may call; the thread a read, the reply a write of its text alone', () => {
    for (const tool of [AI_AUTOMATION_COMMENT_TOOL, AI_AUTOMATION_COMMENT_REPLY_TOOL]) {
      expect(isAiAutomationOnlyTool(tool), tool).toBe(true);
      expect(aiAutomationTurnAdmitsCall(tool, {}, []), tool).toBe(true);
    }
    expect(isAiAutomationOnlyTool('work.create')).toBe(false);
    expect(AI_AUTOMATION_COMMENT_TOOL_ENTRY).toMatchObject({ classification: 'read', risk_tier: 'read', arg_schema: { properties: {} } });
    expect(AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY).toMatchObject({
      classification: 'write', risk_tier: 'write',
      arg_schema: { required: ['text'], properties: { text: { minLength: 1, maxLength: AI_AUTOMATION_COMMENT_REPLY_MAX_CHARS } } },
    });
    // Whom it goes to and under which thread are the case's: the model names neither.
    expect(Object.keys((AI_AUTOMATION_COMMENT_REPLY_TOOL_ENTRY.arg_schema as { properties: object }).properties)).toEqual(['text']);
    // Its ask and its Chat name it in the owner's words, never by the tool's name.
    expect(tier1CallTitle(AI_AUTOMATION_COMMENT_REPLY_TOOL, { text: 'Yes!', parent_id: 'Ugx1' })).toBe('Reply under a comment on your video');
    expect(tier1CallTitle('case.reply', { body: 'Yes!' })).toBe('Reply to an email');
  });
});

const context = (over: Partial<AiAutomationSourceContext> = {}): AiAutomationSourceContext => ({
  automation_id: 'dsh_channel', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'hands_off' }, auto_on: true,
  comment: true, ...over,
});
const inside = (over: Partial<AiAutomationSourceContext> = {}): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'answer-comments-youtube', ai_automation: context(over) });
const BASE: AdmissionDecision = { verdict: 'ask', risk_tier: 'write', detail: '', authorization_provenance: { pre_lift_approval: 'ask' } };
const LEARNED: GridLearning = { keys: ['k1'], per: 'address', learned: true, approvals: 3 };

const commentReply = (source: ExecutionSource) => gridAdmission({
  source, op: AI_AUTOMATION_COMMENT_REPLY_TOOL, risk: 'write', base: BASE, terms: aiAutomationCommentReplyTerms(),
  args: { text: 'Two years, parts and labour.', parent_id: 'Ugx1' }, learning: () => LEARNED,
});
const emailReply = (source: ExecutionSource) => gridAdmission({
  source, op: 'case.reply', risk: 'write', base: BASE, terms: aiAutomationReplyTerms('reply'),
  args: { body: 'Two years, parts and labour.', to: 'ana@shop.example', answers: { slug: 'gmail', record_id: 'r1' } },
  learning: () => LEARNED,
});

describe('D-410 slice 12g, its third step — its reply: a Reply to the public, asking every time', () => {
  it('is declared whole from what Recued fills in: a Reply that reaches the public, nothing missing', () => {
    expect(opTermDeclarationIssues(aiAutomationCommentReplyTerms(), { argKeys: new Set(['text', 'parent_id']), risk: 'write', packOps: new Map() }, 'terms'))
      .toEqual([]);
    expect(opTermsVerdict(aiAutomationCommentReplyTerms())).toMatchObject({ term: 'reply', rank: 4, reachesPublic: true, incomplete: [] });
    // An email's reply reaches a person.
    expect(opTermsVerdict(aiAutomationReplyTerms('reply'))).not.toHaveProperty('reachesPublic');
  });

  it('asks every time, under every preset, where an email\'s reply learned under the same cell goes on its own', () => {
    for (const preset of ['cautious', 'balanced', 'hands_off'] as const) {
      const asked = commentReply(inside({ grid: { preset } }));
      expect(asked, preset).toMatchObject({ verdict: 'ask', grid: { cell: 'ask_every_time', action: 'ask', term: 'reply' } });
      expect(asked?.verdict === 'ask' ? asked.grid?.pieces : [], preset).toContain(`asks every time: ${PUBLIC_REACH_WORDS}`);
    }
    expect(emailReply(inside({ grid: { preset: 'balanced' } }))).toMatchObject({
      verdict: 'admit', grid: { cell: 'ask_until_learned', action: 'run' },
    });
  });

  it('settles one comment\'s answer: each comment of a thread its own, on its own connection', () => {
    const settles = aiAutomationCommentReplySettles('ana-youtube', 'Ugx1', 'Ugx1.r2');
    expect(settles).toBe('comment:ana-youtube/Ugx1#Ugx1.r2');
    expect(aiAutomationCommentReplySettles('ana-youtube', 'Ugx1', 'Ugx1.r3')).not.toBe(settles);
    expect(aiAutomationCommentReplySettles('ben-youtube', 'Ugx1', 'Ugx1.r2')).not.toBe(settles);
  });
});
