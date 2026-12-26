import { expect, it } from 'vitest';
import { CHAT_MAIN_TURN_SYSTEM_PROMPT, composeChatMainTurnSystemPrompt } from '../chat-turn-executor.js';
import { AUTOMATION_REPLY_OUTPUT_SHAPE, BROWSER_NEXT_ACTION_GUIDANCE, CHAT_OUTPUT_SHAPE, chatThinkingOffPrompt, browserActionContext,
  chatClaudeSystemPrompt, chatOffSystemPrompt, longestChatSystemPrompt } from '../chat-output-policy.js';
import { MAIL_WORK_OUTPUT_SHAPE } from '../mail-work-investigation-guidance.js';
import { MAIL_WORK_PLAN_OUTPUT_SHAPE } from '../mail-work-chat-plan-guidance.js';

it('keeps the reply decision with thinking off and no call example',()=>{
  const prompt=CHAT_MAIN_TURN_SYSTEM_PROMPT.replace(CHAT_OUTPUT_SHAPE,AUTOMATION_REPLY_OUTPUT_SHAPE);
  const off=chatThinkingOffPrompt(prompt,MAIL_WORK_OUTPUT_SHAPE);
  expect(off).toMatch(/^  "automation_reply":/m);
  expect(off).toMatch(/^  "tool_calls": \[\],/m);
  expect(off).toMatch(/^  "events": \[\],/m);
  expect(off).not.toMatch(/^  "reasoning":/m);
  expect(CHAT_MAIN_TURN_SYSTEM_PROMPT).not.toMatch(/^  "automation_reply":/m);
});

it('removes full internal reasoning from the real chat prompt while preserving the remaining envelope and catalog modes', () => {
  for (const mode of ['full', 'index', 'lean-core'] as const) {
    const original = composeChatMainTurnSystemPrompt(mode);
    const off = chatThinkingOffPrompt(original, MAIL_WORK_OUTPUT_SHAPE);
    expect(original).toContain(CHAT_OUTPUT_SHAPE);
    expect(off).not.toContain('work the answer out here FIRST');
    expect(off).not.toContain('Show any arithmetic step by step');
    expect(off).not.toMatch(/^  "reasoning":/m);
    expect(off).toContain('Omit the "reasoning" field');
    for (const field of ['response', 'events', 'tool_calls', 'nothing_outstanding']) expect(off).toContain(`"${field}"`);
    expect(off).not.toContain(BROWSER_NEXT_ACTION_GUIDANCE);
  }
  expect(composeChatMainTurnSystemPrompt('full')).toBe(CHAT_MAIN_TURN_SYSTEM_PROMPT);
});

// 2026-12-25 — Sonnet 5.6, Opus 5.6 and Haiku 5.5 declined Chat's message 7 of 7 with the line, and answered 7 of 7 without.
it('asks no Claude for its whole working, in any prompt Chat sends one, and changes nothing else', () => {
  const asksForWorking = /"reasoning": "<work|FIRST, in full|step by step/u;
  const prompts = [...(['full', 'index', 'lean-core'] as const).map((mode) => composeChatMainTurnSystemPrompt(mode)),
    CHAT_MAIN_TURN_SYSTEM_PROMPT.replace(CHAT_OUTPUT_SHAPE, AUTOMATION_REPLY_OUTPUT_SHAPE),
    CHAT_MAIN_TURN_SYSTEM_PROMPT.replace(CHAT_OUTPUT_SHAPE, MAIL_WORK_PLAN_OUTPUT_SHAPE)];
  for (const prompt of prompts) {
    expect(chatClaudeSystemPrompt(prompt)).not.toMatch(asksForWorking);
    expect(chatOffSystemPrompt(prompt, true)).not.toMatch(asksForWorking);
  }
  const lines = CHAT_MAIN_TURN_SYSTEM_PROMPT.split('\n'), kept = chatClaudeSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT).split('\n');
  expect(lines.filter((line) => !kept.includes(line))).toEqual([expect.stringMatching(asksForWorking)]);
  expect(kept).toEqual(lines.filter((line) => !asksForWorking.test(line)));
  // The packet is measured by a prompt no shorter than the one a Claude gets.
  expect(longestChatSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, false).length).toBeGreaterThan(kept.join('\n').length);
});

it('also removes the legacy mail-work reasoning request and leaves the current plan schema intact', () => {
  const off = chatThinkingOffPrompt(MAIL_WORK_OUTPUT_SHAPE, MAIL_WORK_OUTPUT_SHAPE);
  expect(off).not.toMatch(/^  "reasoning":/m);
  expect(off).not.toContain('one short sentence explaining');
  expect(chatThinkingOffPrompt(MAIL_WORK_PLAN_OUTPUT_SHAPE, MAIL_WORK_OUTPUT_SHAPE)).toBe(MAIL_WORK_PLAN_OUTPUT_SHAPE);
  const evidence = 'Owner text says: "reasoning": "keep this evidence"';
  expect(chatThinkingOffPrompt(evidence, MAIL_WORK_OUTPUT_SHAPE, true)).toBe(evidence);
});

it('bounds browser output at an observation only for host-identified browser turns', () => {
  expect(browserActionContext([{}], [])).toBe(true);
  expect(browserActionContext([], [{ tool_name: 'browser-toolkit/act-on-web-page' }])).toBe(true);
  expect(browserActionContext([], [{ tool_name: 'recued-core/read-web-table' }])).toBe(true);
  expect(browserActionContext([], [{ tool_name: 'recued-core/read-web-element' }])).toBe(true);
  expect(browserActionContext([], [{ tool_name: 'recued-core/type-into-web-page' }])).toBe(true);
  expect(browserActionContext([], [{ tool_name: 'mail/send' }])).toBe(false);
  expect(browserActionContext(undefined, undefined)).toBe(false);
  const off = chatThinkingOffPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, MAIL_WORK_OUTPUT_SHAPE, true);
  expect(off).toContain(BROWSER_NEXT_ACTION_GUIDANCE);
  expect(off).toContain('after navigation or form submission');
  expect(off).toContain('Return that observation before planning');
});

// 2026-12-21 (the owner: "do step 1") — the source a call resolves to swaps its thinking-off prompt in AFTER the trim, so
//   every trim and fold measures the longer of the two. In browser work that is the off prompt (+343 estimated tokens
//   on the real chat prompt); outside it, the base.
it('measures the longer of the two prompts a chat call may be sent with', () => {
  expect(chatOffSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, true))
    .toBe(chatThinkingOffPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, MAIL_WORK_OUTPUT_SHAPE, true));
  const bytes = (text: string) => Buffer.byteLength(text, 'utf8');   // what the estimate counts
  const browserOff = chatOffSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, true);
  expect(bytes(browserOff)).toBeGreaterThan(bytes(CHAT_MAIN_TURN_SYSTEM_PROMPT));
  expect(longestChatSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, true)).toBe(browserOff);
  expect(bytes(chatOffSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, false))).toBeLessThan(bytes(CHAT_MAIN_TURN_SYSTEM_PROMPT));
  expect(longestChatSystemPrompt(CHAT_MAIN_TURN_SYSTEM_PROMPT, false)).toBe(CHAT_MAIN_TURN_SYSTEM_PROMPT);
  // A prompt with no output shape to swap is sent as it is either way.
  expect(longestChatSystemPrompt('plain', true)).toBe('plain');
});
