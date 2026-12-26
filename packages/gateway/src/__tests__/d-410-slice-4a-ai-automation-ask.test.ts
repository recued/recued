/** D-410 slice 4a, part 2 — an AI automation's held call asks in the owner's words, in every channel (§1.1, §15.5): its
 *  automation proposes it, a reply is named by what it does, the rows its host wrote are listed in place of its
 *  arguments (the reply's text at up to 4,096, D-409 ruling 9), and why it asks follows in a paragraph of its own: the
 *  reason in words and what a no does. Since 2026-12-24 how its grid came to it (the case's rank, the action's term and
 *  rank, the cell) is in no text: the app's card shows it. Built from the checkpoint, so a boot re-raise says the same. */
import { describe, expect, it } from 'vitest';
import {
  aiAutomationAskRows, aiAutomationOf, decideInsideAiAutomation, goalTurnSource, type Checkpoint, type ExecutionSource,
} from '@recued/contracts';

import {
  ASK_MESSAGE_TEXT_BUDGET, buildGatheredPreflightAsk, buildPreflightAsk, type GatheredHoldAsk,
} from '../preflight-reconciliation.js';

const SOURCE = {
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'd410-desk',
  ai_automation: { automation_id: 'dsh_1', case_id: 'case_1', incident_rank: 'normal', grid: { preset: 'balanced' } },
} as unknown as ExecutionSource;
const WHY = aiAutomationAskRows(decideInsideAiAutomation({
  automationId: 'dsh_1', grid: { preset: 'balanced' }, incident: 'normal', action: 4, actionBecause: 'Reply',
  term: 'reply', send: { isReply: true, reachLimited: true }, rehearsal: true,
}), { inCase: true });
const replyRows = (body: string) => [
  { label: 'Reply', value: body, ai_written: true as const },
  { label: 'To', value: 'Ana Ortiz <ana@shop.example>' },
  { label: 'Thread', value: '“Quick question”' },
];
const ARGS = (body: string) => ({
  body, to: 'ana@shop.example', answers: { slug: 'work', record_id: 'mail:a461b472cb41a9ec3dee5c90cf8e4a78' },
});
const held = (
  n: number, tool: string, args: Record<string, unknown>, context: Record<string, unknown>,
): GatheredHoldAsk => ({
  checkpoint: {
    checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`, step_state: {}, created_at: n,
    raw_op: { tier1_tool: tool, op_id: tool, catalog_slug: 'recued:tier1', operation: tool, connection_name: '',
      op_args: args, risk_tier: 'write', execution_source: SOURCE },
    preflight_context: { tool_slug: tool, risk_tier: 'write', ...context },
  } as unknown as Checkpoint,
  context: { raw_op: { op_id: tool }, tool_slug: tool, risk_tier: 'write' },
  item: { summary: tool, args_preview: args },
});
const reply = (body: string, extra: Record<string, unknown> = {}) => {
  const hold = held(1, 'case.reply', ARGS(body), { held_details: replyRows(body), ai_automation_rows: WHY, ...extra });
  return buildPreflightAsk({ checkpoint: hold.checkpoint, context: hold.context }).message;
};
const WHY_LINES = [
  '- Why: its settings ask you until you have approved this a few times',
  '- If you deny: the case becomes yours, and its AI only drafts in it until you hand it back',
];
const WORKINGS = ['- Case:', '- Action:', '- Its grid:', 'rank 4 of 5'];
const RAW = ['case.reply', 'answers', 'slug', 'record_id', 'mail:a461', 'body:', 'An AI agent', ...WORKINGS];

describe('D-419 §5.11 — words beside the answer', () => {
  it('a goal\'s call invites them, for the goal reads them; no other held call does', () => {
    const extras = (source: ExecutionSource) => {
      const { checkpoint, context } = held(1, 'goal.send_email', { to: 'ana@shop.example' }, {});
      return buildPreflightAsk({ checkpoint: { ...checkpoint, raw_op: { ...checkpoint.raw_op!, execution_source: source } }, context }).extras;
    };
    expect(extras(goalTurnSource({ goal_id: 'goal_1', wake_id: 'wake_1', uses: { kinds: ['mail'], packs: [] } }, { chat_session_id: 'goal_goal_1', turn_id: 't1' }))).toEqual({ note_prompt: 'optional' });
    expect(extras(SOURCE)).toBeUndefined();
    expect(extras({ channel: 'chat', actor: 'user_self', chat_session_id: 'cs_1' } as unknown as ExecutionSource)).toBeUndefined();
  });
});

describe('D-410 slice 4a — an AI automation\'s ask, in the owner\'s words, in every channel (§15.5)', () => {
  it('a reply: its automation, what it would send whole, to whom and in which thread, then why it asks', () => {
    expect(aiAutomationOf(SOURCE), 'the source is an automation\'s').toBeDefined();
    const body = 'Hello Ana, thank you for writing. We open 9 to 1 on Saturdays, and the order you placed last week '
      + 'ships on Monday. '.repeat(3);
    const { title, text } = reply(body).plain!;
    expect(title).toBe('Approve: Reply to an email');
    expect(text.split('\n')).toEqual([
      'Your AI automation wants to reply to an email:',
      `- Reply: ${body.trim()}`,
      '- To: Ana Ortiz <ana@shop.example>',
      '- Thread: “Quick question”',
      '',
      ...WHY_LINES,
      '',
      'This changes data outside Recued, so it waits for your yes.',
    ]);
    for (const raw of RAW) expect(text).not.toContain(raw);
  });

  it('the app\'s text: its opening and Technical line where the card reads them, then the same rows', () => {
    const body = 'We open 9 to 1 on Saturdays.';
    const message = reply(body);
    expect(message.title).toBe('Approve: Reply to an email');
    const lines = message.text.split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'Your AI automation wants to reply to an email.',
      'Write actions change data outside Recued, so Recued held it for you.',
      'Technical: tool case.reply.',
    ]);
    expect(message.text).toContain(`\n\n- Reply: ${body}\n- To: Ana Ortiz <ana@shop.example>\n- Thread: “Quick question”\n\n${WHY_LINES.join('\n')}\n\n`);
    expect(message.text.trimEnd().endsWith('Approve?')).toBe(true);
    // Its arguments are not listed as well, nor how its grid came to it.
    for (const gone of ['record_id', ...WORKINGS]) expect(message.text).not.toContain(gone);
  });

  it('a long reply takes what is left of a Telegram message, and why it asks is never cut', () => {
    const body = Array.from({ length: 250 }, (_, i) => `Sentence ${String(i + 1)} of a long reply to Ana.`).join(' ');
    const { title = '', text } = reply(body).plain!;
    const room = ASK_MESSAGE_TEXT_BUDGET - 160;
    expect(title.length + 2 + text.length).toBeLessThanOrEqual(room);
    expect(title.length + 2 + text.length, 'it used the room').toBeGreaterThan(room - 5);
    const line = text.split('\n').find((row) => row.startsWith('- Reply: '))!;
    expect(line.endsWith('… (the rest in Recued)')).toBe(true);
    expect(line.length).toBeGreaterThan(2_500);
    for (const row of WHY_LINES) expect(text).toContain(`\n${row}\n`);
  });

  it('a call its host wrote no rows of keeps its arguments, and says why it asks after them', () => {
    const task = held(2, 'work.create', { kind: 'task', title: 'Call Ana back about Saturday' }, { ai_automation_rows: WHY });
    const { plain, text } = buildPreflightAsk({ checkpoint: task.checkpoint, context: task.context }).message;
    expect(plain!.text.split('\n').slice(0, 3)).toEqual([
      'Your AI automation wants to add a task:', '  Call Ana back about Saturday', '',
    ]);
    expect(plain!.text).toContain(`\n\n${WHY_LINES.join('\n')}\n\n`);
    expect(text).toContain('Title: Call Ana back about Saturday');
    expect(text).toContain(`\n\n${WHY_LINES.join('\n')}\n\n`);
  });

  it('a recipe\'s hold that carries them says why it asks too, after what it would do, in the app\'s text and a message\'s', () => {
    const checkpoint = {
      checkpoint_id: 'cp-r', run_id: 'run-r', gated_step_id: 'send', created_at: 1,
      step_state: { send: { input: { to: ['ana@shop.example'], subject: 'Hours' } } },
      preflight_context: { tool_slug: 'mail-send', risk_tier: 'write', recipe_title: 'Answer customers', ai_automation_rows: WHY },
    } as unknown as Checkpoint;
    const { text, plain } = buildPreflightAsk({
      checkpoint, context: { recipe_id: 'answer-customers', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write' },
    }).message;
    for (const said of [text, plain!.text]) {
      expect(said).toContain(`\n\n${WHY_LINES.join('\n')}\n\n`);
      for (const gone of WORKINGS) expect(said).not.toContain(gone);
    }
    expect(plain!.text.split('\n')[0]).toBe('"Answer customers" wants to go ahead.');
    // An older hold, which recorded no recipe title, says it too.
    const untitled = { ...checkpoint, preflight_context: { ...checkpoint.preflight_context, recipe_title: undefined } } as Checkpoint;
    const older = buildPreflightAsk({
      checkpoint: untitled, context: { recipe_id: 'answer-customers', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write' },
    }).message.plain!.text;
    expect(older.split('\n')[0]).toMatch(/^Recipe answer-customers wants to run/);
    expect(older).toContain(`\n\n${WHY_LINES.join('\n')}\n\n`);
  });

  it('an approval of several lists no one call\'s reasons', () => {
    const task = (n: number) => held(n, 'work.create', { kind: 'task', title: `Task ${String(n)}` }, { ai_automation_rows: WHY });
    const { text, plain } = buildGatheredPreflightAsk([task(3), task(4)]).message;
    for (const said of [text, plain!.text]) expect(said).not.toMatch(/Its grid|its settings ask you|If you deny/u);
  });
});

describe('D-410 slice 4b — an AI automation\'s ask names its automation and its case, in every channel (§15.5, §17.1)', () => {
  const NAMES = { ai_automation_names: { automation: 'Front desk', case_chat: 'Quick question' } };
  const taskAsk = (context: Record<string, unknown>, source: ExecutionSource = SOURCE) => {
    const task = held(5, 'work.create', { kind: 'task', title: 'Call Ana back about Saturday' }, { ai_automation_rows: WHY, ...context });
    const checkpoint = { ...task.checkpoint, raw_op: { ...task.checkpoint.raw_op!, execution_source: source } } as Checkpoint;
    return buildPreflightAsk({ checkpoint, context: task.context }).message;
  };

  it('by its name, in the app\'s text and a message\'s; a hold that recorded none says "Your AI automation"', () => {
    const { text, plain } = taskAsk(NAMES);
    expect(text.split('\n')[0]).toBe('Your AI automation “Front desk” wants to add a task.');
    expect(plain!.text.split('\n')[0]).toBe('Your AI automation “Front desk” wants to add a task:');
    expect(reply('We open 9 to 1.', NAMES).plain!.text.split('\n')[0]).toBe('Your AI automation “Front desk” wants to reply to an email:');
    expect(taskAsk({}).plain!.text.split('\n')[0]).toBe('Your AI automation wants to add a task:');
  });

  it('a call its card cannot change names its case\'s Chat, named and never linked, where the change line would be', () => {
    const { text, plain } = taskAsk(NAMES);
    expect(text).toContain(`\n\n${WHY_LINES.join('\n')}\n\nIts case is the chat “Quick question” in Recued.\n\nApprove?`);
    expect(plain!.text.endsWith(`This changes your data in Recued, so it waits for your yes.\n\nIts case is the chat “Quick question” in Recued.`))
      .toBe(true);
    for (const said of [text, plain!.text]) expect(said).not.toMatch(/https?:|#chat|chat_1|case_1/u);
  });

  it('a reply its card can change says its Chat once, by the change line', () => {
    const { text, plain } = reply('We open 9 to 1.', { ...NAMES, change_in_chat: 'Quick question' });
    for (const said of [text, plain!.text]) {
      expect(said).toContain('To change it first, open the chat “Quick question” in Recued.');
      expect(said).not.toContain('Its case is');
    }
  });

  it('each name on one line, cut where it runs long; one that is not text, or blank, is not said', () => {
    const long = `Ana asks\nabout ${'Saturday '.repeat(30)}`;
    const { plain } = taskAsk({ ai_automation_names: { automation: '  Front\n desk ', case_chat: long } });
    const lines = plain!.text.split('\n');
    expect(lines[0]).toBe('Your AI automation “Front desk” wants to add a task:');
    const caseLine = lines.at(-1)!;
    expect(caseLine).toMatch(/^Its case is the chat “Ana asks about Saturday Saturday .*…” in Recued\.$/u);
    expect(caseLine.length).toBe('Its case is the chat “” in Recued.'.length + 120);
    for (const names of [{ automation: 3, case_chat: ' ' }, 'Front desk', null, ['Front desk']]) {
      const said = taskAsk({ ai_automation_names: names }).plain!.text;
      expect(said.split('\n')[0]).toBe('Your AI automation wants to add a task:');
      expect(said).not.toContain('Its case is');
    }
  });

  it('only an automation\'s call says them, and an approval of several says no one call\'s case', () => {
    const chat = { channel: 'chat', actor: 'user_self', session_id: 'chat_1' } as unknown as ExecutionSource;
    const { plain } = taskAsk(NAMES, chat);
    expect(plain!.text.split('\n')[0]).toBe('The AI in your chat wants to add a task:');
    expect(plain!.text).not.toContain('Its case is');
    const task = (n: number) => held(n, 'work.create', { kind: 'task', title: `Task ${String(n)}` }, { ai_automation_rows: WHY, ...NAMES });
    const several = buildGatheredPreflightAsk([task(6), task(7)]).message;
    for (const said of [several.text, several.plain!.text]) expect(said).not.toContain('Its case is');
  });
});
