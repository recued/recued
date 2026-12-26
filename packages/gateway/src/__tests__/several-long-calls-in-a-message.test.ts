/** 2026-12-25 — several held calls in one message (Telegram, Slack, email). One held email shows all of its text there; two of
 *  them showed the first 96 characters each, and two long ones none at all: "1. (args unavailable) 2. (args unavailable)",
 *  above the button that sends both. Now their values take the room a message has, and the message never outgrows it. */
import { describe, expect, it } from 'vitest';
import { heldArgsPreview, summarizeArgsPreview, type Checkpoint, type ListedCall } from '@recued/contracts';
import { ASK_MESSAGE_ROOM, buildGatheredPreflightAsk, buildPreflightAsk, type GatheredHoldAsk } from '../index.js';

const RULES = Array.from({ length: 60 }, (_, n) => `House rule ${String(n + 1)}: please leave the hall as you found it, and put the chairs back against the wall.`).join(' ');
const NAMES = Array.from({ length: 100 }, (_, n) => `guest${String(n + 1)}`);
const mail = (name: string, text: string): Record<string, unknown> => ({ from: 'robin', to: [`${name}@example.com`], subject: 'Your booking', body: `Hi ${name}, ${text}`, body_format: 'text' });
const kept = (args: Record<string, unknown>): ListedCall => { const held = heldArgsPreview(args); return { summary: summarizeArgsPreview(held.args_preview, held.args_brief), ...held }; };

/** What a message says of several mails, in each of the ways they wait together. */
const loop = (calls: readonly ListedCall[]) => buildPreflightAsk({
  checkpoint: { checkpoint_id: 'cp', run_id: 'run', recipe_id: 'hall-notes', gated_step_id: 'send', step_state: {}, created_at: 0 } as Checkpoint,
  context: { recipe_id: 'hall-notes', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write', foreach_cover: { total: calls.length, items: calls } },
}).message;
const together = (calls: readonly ListedCall[]) => buildGatheredPreflightAsk(calls.map((item, n): GatheredHoldAsk => ({
  checkpoint: { checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`, recipe_id: 'hall-note', gated_step_id: 'send', step_state: {}, created_at: n } as Checkpoint,
  context: { recipe_id: 'hall-note', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write' },
  item,
}))).message;
const size = ({ plain }: ReturnType<typeof loop>): number => plain!.title!.length + 2 + plain!.text.length;

describe('several held emails in one message', () => {
  it.each([['a loop', loop], ['calls held together', together]] as const)('%s: long ones take the room the message has, and never more', (_how, message) => {
    for (const count of [2, 3, 5, 12]) {
      const said = message(NAMES.slice(0, count).map((name) => kept(mail(name, RULES))));
      expect(said.text + said.plain!.text).not.toContain('unavailable');
      expect(size(said), `${String(count)} emails`).toBeLessThanOrEqual(ASK_MESSAGE_ROOM);
      for (const name of NAMES.slice(0, count)) expect(said.plain!.text).toContain(`Hi ${name}, House rule 1`);
      expect(said.plain!.text).toContain('Where it says “…”, the rest is in Recued.');
      expect(said.plain!.text.trimEnd().endsWith(`Approve all ${String(count)}?`)).toBe(true);
    }
    // Of two, far more than the line a card's text gives each.
    const [first, second] = message(['ella', 'ben'].map((name) => kept(mail(name, RULES)))).plain!.text.split('\n').filter((line) => /^ {2}\d\. /u.test(line));
    expect(Math.min(first!.length, second!.length)).toBeGreaterThan(1_100);
  });

  it('short ones are there whole', () => {
    const text = 'the hall is yours on Saturday from 2 pm. Please bring the deposit of £50, and leave the key with the caretaker, who lives next door. The heating takes an hour.';
    const said = loop(['ella', 'ben', 'cara'].map((name) => kept(mail(name, text)))).plain!.text;
    for (const name of ['ella', 'ben', 'cara']) expect(said).toContain(`Hi ${name}, ${text}`);
    expect(said).not.toContain('…');
  });

  it('a loop of a hundred names those it has no room for by their number', () => {
    const said = loop(NAMES.map((name) => kept(mail(name, RULES)))).plain!.text;
    expect(said).toContain('for 100 items');
    expect(said).toMatch(/and \d+ more/u);
  });

  it('a call kept with nothing at all falls back on its line, and a cover read back malformed on the count', () => {
    expect(loop([{ summary: 'to: ella@example.com' }, { summary: 'to: ben@example.com' }] as never).text).not.toContain('ella@example.com');
    expect(together([{ summary: 'to: ella@example.com' }, { summary: 'to: ben@example.com' }]).plain!.text).toContain('to: ella@example.com');
  });
});
