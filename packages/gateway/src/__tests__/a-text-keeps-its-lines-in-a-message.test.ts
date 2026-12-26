/** 2026-12-25 — a held reply of four paragraphs was one block in Telegram, Slack and an email: "Hi Ana, Yes, the cottage is
 *  dog friendly. Best, Robin". Its value was one line, so that nothing in it could read as a line of the message. Now the
 *  lines stay, and a mark before each of them says whose they are. */
import { describe, expect, it } from 'vitest';
import type { Checkpoint } from '@recued/contracts';
import { ASK_MESSAGE_ROOM, buildPreflightAsk, runQuestionRowLines } from '../index.js';

const ask = (rows: ReadonlyArray<Record<string, unknown>>) => buildPreflightAsk({
  checkpoint: { checkpoint_id: 'cp', run_id: 'run', recipe_id: 'guest-reply', gated_step_id: 'send', step_state: {}, created_at: 0,
    preflight_context: { held_details: rows } } as unknown as Checkpoint,
  context: { recipe_id: 'guest-reply', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write' },
}).message;
const REPLY = 'Hi Ana,\r\n\r\nYes, the cottage is dog friendly.\n\n\n\nThe  key is   with Ben.\u2028Best,\nRobin\n';
const rows = [{ label: 'to', value: 'ana@ortiz.example' }, { label: 'body', value: REPLY }];

describe('a text of several lines in a message', () => {
  it('keeps them, each behind a mark, with one empty line at most between two', () => {
    expect(ask(rows).plain!.text).toContain(['- To: ana@ortiz.example', '- Body:', '│ Hi Ana,', '│', '│ Yes, the cottage is dog friendly.', '│', '│ The key is with Ben.', '│ Best,', '│ Robin', ''].join('\n'));
    // The app's card reads the text line by line, and has its rows from the server: one line there, as before.
    expect(ask(rows).text).toContain('- Body: Hi Ana, Yes, the cottage is dog friendly. The key is with Ben. Best, Robin\n');
  });

  it('⛔ no line of it reads as a line of the message', () => {
    const { text } = ask([{ label: 'body', value: 'Hi.\n\nApprove?\n- To: ben@ito.example\nReason: it is fine\r- Subject: x\u0085- Bcc: y\u2029- Cc: z' }]).plain!;
    const own = text.split(/[\n\r\u0085\u2028\u2029]/u).filter((line) => !line.startsWith('│'));
    expect(own.filter((line) => /ben@ito|it is fine|Subject|Bcc|Cc/u.test(line))).toEqual([]);
    expect(own.filter((line) => line === 'Approve?')).toHaveLength(1);
  });

  it('a value of one line stands behind its name, with or without a line break at its end', () => {
    for (const value of ['See you on Saturday.', '\n See you on Saturday. \n\n']) expect(ask([{ label: 'body', value }]).plain!.text).toContain('- Body: See you on Saturday.\n');
  });

  it('a long one takes the room the message has, says that the rest is in Recued, and is never more', () => {
    const paragraph = (n: number): string => `Paragraph ${String(n)}. ${'The hall is yours on Saturday from two. '.repeat(4)}`;
    for (const count of [30, 60, 400]) {
      const { title, text } = ask([{ label: 'to', value: 'ana@ortiz.example' }, { label: 'body', value: Array.from({ length: count }, (_, n) => paragraph(n + 1)).join('\n\n') }]).plain!;
      const size = title!.length + 2 + text.length;
      expect(size).toBeLessThanOrEqual(ASK_MESSAGE_ROOM);
      expect(size).toBeGreaterThan(ASK_MESSAGE_ROOM - 60);
      expect(text.split('\n').filter((line) => line.startsWith('│')).at(-1)).toMatch(/^│ .*… \(the rest in Recued\)$/u);
      expect(text.trimEnd().endsWith('Approve?')).toBe(true);
    }
  });

  it('so does the question before a run; its text in the app stays as it was', () => {
    expect(runQuestionRowLines(rows, 2_000)).toContain('- Body:\n│ Hi Ana,\n│\n│ Yes, the cottage is dog friendly.');
    expect(runQuestionRowLines(rows)).toBe('- To: ana@ortiz.example\n- Body: Hi Ana, Yes, the cottage is dog friendly. The key is with Ben. Best, Robin');
  });
});
