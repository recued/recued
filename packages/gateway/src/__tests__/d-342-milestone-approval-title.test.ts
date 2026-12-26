/** 2026-12-16 (D-342 §81; the pursuits demo's fifth year) — a milestone's ending is put to the owner as one. On the wedding's
 *  evening the owner wrote "I didn't miss a note, and Mum cried. Thirty years after I stopped playing.", and the approval
 *  read "Approve: Change a thing you own", its card naming the milestone a "Thing". The hold keeps the names its ask was
 *  given (`value_labels`, read off the record by the server's `workAskLabels`), so its title, its card and the plain
 *  words for Telegram, Slack and email say what it is. */
import { describe, expect, it } from 'vitest';
import type { Checkpoint } from '@recued/contracts';
import { buildPreflightAsk } from '../preflight-reconciliation.js';

const held = (args: Record<string, unknown>, value_labels: Record<string, unknown>) => ({
  checkpoint: {
    checkpoint_id: 'cp-1', run_id: 'run-1', step_state: {}, created_at: 1,
    raw_op: { tier1_tool: 'work.update', op_id: 'work.update', catalog_slug: 'recued:tier1', operation: 'work.update', connection_name: '',
      op_args: args, risk_tier: 'write', execution_source: { channel: 'messenger', vendor: 'telegram', actor: 'user_self',
        chat_session_id: 'messenger:telegram:1', turn_id: 't', user_id: 'owner' } },
    preflight_context: { tool_slug: 'work.update', risk_tier: 'write', value_labels, kind_grant: {
      channel: 'chat', actor: 'user_self', channel_session_id: 'chat:messenger:telegram:1', ingredient_slug: 'recued:tier1',
      operation_id: 'work.update:asset', risk_tier: 'write', name: 'Change a thing you own', ttl_ms: 3_600_000, max_uses: 100 } },
  } as unknown as Checkpoint,
  context: { raw_op: { op_id: 'work.update' }, tool_slug: 'work.update', risk_tier: 'write' },
});
const ENDING = { kind: 'asset', id: 'm1', ended_as: 'reached' };
const NAMES = { id: { m1: 'Play at Ciara’s wedding' }, ended_as: { reached: 'Reached' } };

describe('D-342 §81 — a milestone\'s ending is asked as one', () => {
  it('its title, its card and its plain words name the milestone, and its record is no thing', () => {
    const { message } = buildPreflightAsk(held(ENDING, { ...NAMES, kind: { asset: 'Milestone' } }));
    expect(message.title).toBe('Approve: Mark a milestone reached');
    expect(message.text).toContain('Milestone: Play at Ciara’s wedding');
    expect(message.plain!.title).toBe('Approve: Mark a milestone reached');
    expect(message.plain!.text.split('\n').slice(0, 2))
      .toEqual(['The AI in your Telegram chat wants to mark a milestone reached:', '  Play at Ciara’s wedding']);
    expect(message.text.split('\n')[0]).toBe('The AI in your Telegram chat wants to mark a milestone reached.');
    // The record is no "Thing". "Allow in this chat" still names its pass by the switch it turns on, which covers every
    // change to an asset, a car's as a milestone's.
    expect(message.text).not.toContain('Thing:');
  });

  it('a hold kept without the record\'s kind reads from its arguments as a pursuit\'s ending', () => {
    const { message } = buildPreflightAsk(held(ENDING, NAMES));
    expect(message.title).toBe('Approve: Mark a pursuit reached');
    expect(message.text).toContain('Pursuit: Play at Ciara’s wedding');
  });

  it('a thing the owner owns is still one', () => {
    const { message } = buildPreflightAsk(held({ kind: 'asset', id: 'a1', place: 'Garage' }, { id: { a1: 'Family car' } }));
    expect(message.title).toBe('Approve: Change a thing you own');
    expect(message.text).toContain('Thing: Family car');
  });
});

// 2026-12-16 (D-342; the owner: "do the still open items") — its details by the card's names: the plain words read
//   "ended_as: Reached" under the milestone where the card read "Ended as: Reached".
const heldCall = (tool: string, args: Record<string, unknown>, value_labels: Record<string, unknown>) => {
  const call = held(args, value_labels);
  const raw = call.checkpoint.raw_op as unknown as Record<string, unknown>;
  Object.assign(raw, { tier1_tool: tool, op_id: tool, operation: tool });
  Object.assign(call.checkpoint.preflight_context as unknown as Record<string, unknown>, { tool_slug: tool });
  return { ...call, context: { raw_op: { op_id: tool }, tool_slug: tool, risk_tier: 'write' } };
};

describe('D-342 (2026-12-16) — a pursuit\'s approval names its details as its card does', () => {
  it('a milestone\'s ending reads "Ended as: Reached", in its plain words and its rows', () => {
    const { message } = buildPreflightAsk(held(ENDING, { ...NAMES, kind: { asset: 'Milestone' } }));
    expect(message.plain!.text.split('\n').slice(0, 3)).toEqual(['The AI in your Telegram chat wants to mark a milestone reached:',
      '  Play at Ciara’s wedding', '  Ended as: Reached']);
    expect(message.text).toContain('  Ended as: Reached');
    expect(`${message.text}${message.plain!.text}`).not.toContain('ended_as');
  });

  it('a new milestone reads its target date, and not the type or the flag its title says', () => {
    const create = { kind: 'asset', type: 'pursuit', title: 'Play at Ciara’s wedding', milestone: true, belongs_to: 'p1',
      dates: { target_on: '2027-09-18' } };
    const { message } = buildPreflightAsk(heldCall('work.create', create, { belongs_to: { p1: 'Play the piano again' },
      milestone: { true: 'A milestone: a date on the path' } }));
    expect(message.plain!.title).toBe('Approve: Add a milestone');
    expect(message.plain!.text.split('\n').slice(0, 4)).toEqual(['The AI in your Telegram chat wants to add a milestone:',
      '  Play at Ciara’s wedding', '  Part of: Play the piano again', '  Target date: Sat 18 Sep 2027']);
    expect(`${message.text}${message.plain!.text}`).not.toMatch(/type: |target[_ ]on|A milestone: a date/iu);
  });

  it('a pursuit\'s Where I am reads by that name, where check-in 3 asked "Attributes where i am"', () => {
    const { message } = buildPreflightAsk(held({ kind: 'asset', id: 'p1', attributes: { where_i_am: 'Just pieces, no scales' } },
      { id: { p1: 'Play the piano again' }, kind: { asset: 'Pursuit' } }));
    expect(message.plain!.title).toBe('Approve: Change a pursuit');
    expect(message.plain!.text.split('\n').slice(0, 3)).toEqual(['The AI in your Telegram chat wants to change a pursuit:',
      '  Play the piano again', '  Where I am: Just pieces, no scales']);
    expect(message.text).toContain('\n  Where I am: Just pieces, no scales');
    // Its key as printed before ("attributes.where_i_am") or as words ("Attributes where i am").
    expect(`${message.text}${message.plain!.text}`).not.toMatch(/attributes|where_i_am/iu);
  });
});
