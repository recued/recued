/** D-410 slice 4a, part 2 — why an AI automation's call asks the owner, as the rows its ask shows in every channel
 *  (`aiAutomationAskRows`, §15.5, §17.1), and a reply named by what it does (`tier1CallTitle`). The rows are the
 *  decision's own: its ranks, term and cell, then each piece its log's Why keeps beyond the cell (§8). */
import { describe, expect, it } from 'vitest';

import {
  aiAutomationAskKind, aiAutomationAskText, aiAutomationAskRows, AI_AUTOMATION_ASKS_APPROVE_MAX, AI_AUTOMATION_REPLY_TOOL, BATCH_ASK_MAX_MEMBERS,
  decideInsideAiAutomation, tier1CallTitle, type GridDecisionInput,
} from '../index.js';

const decide = (input: Partial<GridDecisionInput>) => decideInsideAiAutomation({
  automationId: 'dsh_1', grid: { preset: 'balanced' }, incident: 'normal', action: 4, actionBecause: 'Reply',
  term: 'reply', send: { isReply: true, reachLimited: true }, ...input,
});
const DENY = { label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' };

describe('D-410 slice 4a — the rows an AI automation\'s ask shows (§15.5)', () => {
  it('a reply in rehearsal whose cell asks anyway: its case, its term and rank, the cell, why in words, and what a no does', () => {
    expect(aiAutomationAskRows(decide({ rehearsal: true }), { inCase: true })).toEqual([
      { label: 'Case', value: 'Normal', detail: true },
      { label: 'Action', value: 'Reply, rank 4 of 5', detail: true },
      { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true },
      { label: 'Why', value: 'its settings ask you until you have approved this a few times' },
      DENY,
    ]);
  });

  it('2026-12-24 — a call only its cell holds says so in words, by its case; one that runs, or has a reason of its own, does not', () => {
    const why = (input: Partial<GridDecisionInput>) =>
      aiAutomationAskRows(decide(input), { inCase: true }).filter((row) => row.detail !== true && row.label !== DENY.label);
    expect(why({ incident: 'important', grid: { preset: 'cautious' } }))
      .toEqual([{ label: 'Why', value: 'its settings ask you each time in an important case' }]);
    expect(why({ incident: 'normal', grid: { preset: 'cautious' } }))
      .toEqual([{ label: 'Why', value: 'its settings ask you each time in a normal case' }]);
    // What made it ask is said once: the reason, not the cell beneath it.
    expect(why({ incident: 'routine', grid: { preset: 'hands_off' }, tighten: { promise: 'it promises a refund your notes do not state' } }))
      .toEqual([{ label: 'Asks every time', value: 'it promises a refund your notes do not state' }]);
    const runs = decide({ incident: 'routine', action: 2, actionBecause: 'Create inside', term: 'create_inside', send: undefined });
    expect(runs.action).toBe('run');
    expect(aiAutomationAskRows(runs, { inCase: true }).map((row) => row.label)).toEqual(['Case', 'Action', 'Its grid', 'If you deny']);
    // Learned: it goes on its own, so its cell's name is not why it asks.
    const learned = decide({ learning: () => ({ keys: ['k1'], per: 'address', learned: true, approvals: 3 }) });
    expect(learned).toMatchObject({ cell: 'ask_until_learned', action: 'run' });
    expect(aiAutomationAskRows(learned, { inCase: true }).filter((row) => row.label === 'Why')).toEqual([]);
  });

  it('2026-12-25 — a sender who only looks like someone the owner knows is said first, whatever else made it ask, with how to end it', () => {
    const lookalike = { sender: 'ana@paypa1.com', of: 'paypal.com' };
    const CHECK = { label: 'Check the sender', value: 'ana@paypa1.com looks like an address at paypal.com, which you know, but it is not one' };
    const KNOW = { label: 'If you know them', value: 'open them in Contacts, choose Edit, then Save, and Recued stops warning you about them' };
    const said = (input: Partial<GridDecisionInput>, inCase = true) =>
      aiAutomationAskRows({ ...decide(input), lookalike }, { inCase }).filter((row) => row.detail !== true);
    // Only its cell holds it: the cell still says why, as on any ask.
    expect(said({ incident: 'important', grid: { preset: 'cautious' } }))
      .toEqual([CHECK, { label: 'Why', value: 'its settings ask you each time in an important case' }, KNOW, DENY]);
    // A reason of its own is said beside it, never replaced by it.
    expect(said({ tighten: { promise: 'it promises a refund your notes do not state' } }))
      .toEqual([CHECK, { label: 'Asks every time', value: 'it promises a refund your notes do not state' }, KNOW, DENY]);
    expect(said({ incident: 'important', grid: { preset: 'cautious' } }, false).map((row) => row.label))
      .toEqual(['Check the sender', 'Why', 'If you know them']);
    // In a message a bare domain becomes a link, and this one may be a thief's: only their whole address is written.
    expect(aiAutomationAskText([], aiAutomationAskRows({ ...decide({}), lookalike }, { inCase: true }))).not.toMatch(/(?<!@)paypa1\.com/u);
    // Any other case's ask says none of it.
    expect(aiAutomationAskRows(decide({ incident: 'important' }), { inCase: true }).map((row) => row.label)).not.toContain('Check the sender');
  });

  it('2026-12-24 — an ask the host writes itself lists what it does and why, without how the grid came to it', () => {
    const text = aiAutomationAskText([{ label: 'Reminder', value: 'Hello Ana' }, { label: 'To', value: 'ana@shop.example' }],
      aiAutomationAskRows(decide({}), { inCase: true }));
    expect(text.split('\n')).toEqual([
      'Reminder: Hello Ana', 'To: ana@shop.example',
      'Why: its settings ask you until you have approved this a few times',
      `If you deny: ${DENY.value}`,
    ]);
    expect(text).not.toMatch(/rank|grid|Case:/u);
  });

  it('a task its cell would run says that rehearsal is why it asks', () => {
    const rows = aiAutomationAskRows(decide({
      incident: 'routine', action: 2, actionBecause: 'Create inside', term: 'create_inside', send: undefined, rehearsal: true,
    }), { inCase: true });
    expect(rows).toEqual([
      { label: 'Case', value: 'Routine', detail: true },
      { label: 'Action', value: 'Create inside, rank 2 of 5', detail: true },
      { label: 'Its grid', value: 'Auto, from Balanced', detail: true },
      { label: 'In rehearsal', value: 'every action asks until you switch Auto on' },
      DENY,
    ]);
  });

  it('a cell made stricter shows the grid\'s own cell, then what made it ask every time', () => {
    const rows = aiAutomationAskRows(decide({
      incident: 'routine', grid: { preset: 'hands_off' }, tighten: { promise: 'it promises a refund your notes do not state' },
    }), { inCase: true });
    expect(rows.slice(2)).toEqual([
      { label: 'Its grid', value: 'Auto, from Hands-off', detail: true },
      { label: 'Asks every time', value: 'it promises a refund your notes do not state' },
      DENY,
    ]);
  });

  it('a send that is no Reply under a cell that would let it go: §4\'s cap, in its own words', () => {
    const rows = aiAutomationAskRows(decide({
      incident: 'routine', grid: { preset: 'hands_off' }, actionBecause: 'Send', term: 'send',
      send: { isReply: false, reachLimited: true },
    }), { inCase: false });
    expect(rows).toEqual([
      { label: 'Case', value: 'Routine', detail: true },
      { label: 'Action', value: 'Send, rank 4 of 5', detail: true },
      { label: 'Its grid', value: 'Auto, from Hands-off', detail: true },
      { label: 'Ask until learned instead', value: 'only a Reply in the case goes out on its own, and this is not one' },
    ]);
  });

  it('an op that declares no term says its rank in words; outside a case nothing is said of a no', () => {
    const rows = aiAutomationAskRows(decide({ term: undefined, actionBecause: 'it reaches others' }), { inCase: false });
    expect(rows.find((row) => row.label === 'Action')).toEqual({ label: 'Action', value: 'Rank 4 of 5: send outside', detail: true });
    expect(rows.map((row) => row.label)).not.toContain('If you deny');
  });
});

describe('D-410 slice 4a — a reply named by what it does', () => {
  it('a reply, a follow-up or a reminder; any other name that is no AI tool stays unnamed', () => {
    expect(tier1CallTitle(AI_AUTOMATION_REPLY_TOOL, { body: 'Hi', to: 'ana@shop.example' })).toBe('Reply to an email');
    expect(tier1CallTitle(AI_AUTOMATION_REPLY_TOOL, { body: 'Hi', reminder: true })).toBe('Send a reminder');
    // 2026-12-24 — it answers nobody: the owner's own email got no answer.
    expect(tier1CallTitle(AI_AUTOMATION_REPLY_TOOL, { body: 'Hi', follow_up: true })).toBe('Follow up on your email');
    expect(tier1CallTitle(AI_AUTOMATION_REPLY_TOOL, null)).toBe('Reply to an email');
    expect(tier1CallTitle('case.reply.not', {})).toBeUndefined();
  });
});

describe('D-410 slice 4a, part 2\'s last step — an ask\'s kind, to approve every ask of it at once (§15.5)', () => {
  const reply = { tool: AI_AUTOMATION_REPLY_TOOL, toolWords: 'Reply to an email', automationName: 'Front desk' };

  it('the automation, the action\'s term and the case\'s rank: one key for the kind, said as the owner reads it', () => {
    const kind = aiAutomationAskKind(decide({ incident: 'routine' }), reply);
    expect(kind).toEqual({ key: '["dsh_1","reply","routine"]', words: 'Reply, in Routine cases, by Front desk' });
    // The same three, whatever else the call says or why it asks: the same kind.
    expect(aiAutomationAskKind(decide({ incident: 'routine', rehearsal: true }), { tool: 'other.tool' })?.key).toBe(kind?.key);
    // Any one of the three changed: another kind.
    const keys = [
      aiAutomationAskKind(decide({ incident: 'normal' }), reply),
      aiAutomationAskKind(decide({ incident: 'routine', automationId: 'dsh_2' }), reply),
      aiAutomationAskKind(decide({ incident: 'routine', action: 2, actionBecause: 'Create inside', term: 'create_inside',
        send: undefined }), reply),
    ].map((each) => each?.key);
    expect(new Set([kind?.key, ...keys]).size).toBe(4);
  });

  it('an op with no term is the kind of its tool, said in the call\'s words, else by its name', () => {
    const untermed = decide({ incident: 'normal', action: 3, actionBecause: 'Change a record', term: undefined, send: undefined });
    expect(aiAutomationAskKind(untermed, { tool: 'work.update', toolWords: 'Change a task' })).toEqual({
      key: '["dsh_1","tool:work.update","normal"]', words: 'Change a task, in Normal cases',
    });
    expect(aiAutomationAskKind(untermed, { tool: 'work.update', toolWords: '  ' })?.words).toBe('work.update, in Normal cases');
    // Two tools with no term are two kinds.
    expect(aiAutomationAskKind(untermed, { tool: 'work.create' })?.key).not.toBe(aiAutomationAskKind(untermed, { tool: 'work.update' })?.key);
    // A term the log kept that is no term any more reads as none.
    const gone = { ...untermed, term: 'no_such_term' } as unknown as Parameters<typeof aiAutomationAskKind>[0];
    expect(aiAutomationAskKind(gone, { tool: 'work.update' })?.key).toBe('["dsh_1","tool:work.update","normal"]');
  });

  it('a blank name says no automation; ids that share text never share a key', () => {
    expect(aiAutomationAskKind(decide({ incident: 'routine' }), { ...reply, automationName: '   ' })?.words)
      .toBe('Reply, in Routine cases');
    const a = aiAutomationAskKind({ ...decide({ incident: 'routine' }), automation_id: 'a","reply' }, reply);
    const b = aiAutomationAskKind({ ...decide({ incident: 'routine' }), automation_id: 'a' }, reply);
    expect(a?.key).not.toBe(b?.key);
  });

  it('none for an action ranked 5, which is approved on its own, nor for a decision the log kept wrong', () => {
    expect(aiAutomationAskKind(decide({ incident: 'routine', action: 5, actionBecause: 'Delete', term: 'delete', send: undefined }), reply))
      .toBeUndefined();
    const base = decide({ incident: 'routine' });
    for (const action_rank of [0, 6, 4.5, Number.NaN, '4', undefined, null]) {
      expect(aiAutomationAskKind({ ...base, action_rank } as unknown as typeof base, reply), String(action_rank)).toBeUndefined();
    }
    for (const incident_rank of ['urgent', '', undefined]) {
      expect(aiAutomationAskKind({ ...base, incident_rank } as unknown as typeof base, reply), String(incident_rank)).toBeUndefined();
    }
    expect(aiAutomationAskKind({ ...base, automation_id: 7 } as unknown as typeof base, reply)).toBeUndefined();
    for (const action_rank of [1, 2, 3, 4]) {
      expect(aiAutomationAskKind({ ...base, action_rank } as typeof base, reply), String(action_rank)).toBeDefined();
    }
  });

  it('at most as many asks are approved at once as D-177 gathers into one approval', () => {
    expect(AI_AUTOMATION_ASKS_APPROVE_MAX).toBe(BATCH_ASK_MAX_MEMBERS);
  });
});
