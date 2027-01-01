/** D-343 (the owner, 2026-11-14: "the approval message can be more human friendly") — a held AI
 *  tool call's approval carries its plain words for the channels that show text (Telegram, Slack,
 *  email): what it does and to which records, why it waits, and what "Allow in this chat" lets
 *  happen. No tool name, no raw argument. The app's card reads `text`, which stays as it was. A
 *  recipe's hold and an outside agent's call carry plain words too (the owner: "do 5 then 2"). */
import { describe, expect, it, vi } from 'vitest';
import type { Checkpoint } from '@recued/contracts';
import { tier1CallsTitle, tier1KindsPhrase } from '@recued/contracts';
import { buildGatheredPreflightAsk, buildPreflightAsk, raisePreflightNotify, type GatheredHoldAsk } from '../preflight-reconciliation.js';

const LABELS = { id: { a1: 'Call the plumber', b2: 'Spanish lesson' } };
const hold = (n: number, tool: string, args: Record<string, unknown>, name: string): GatheredHoldAsk => ({
  checkpoint: {
    checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`, step_state: {}, created_at: n,
    raw_op: { tier1_tool: tool, op_id: tool, catalog_slug: 'recued:tier1', operation: tool, connection_name: '', op_args: args,
      risk_tier: 'write', execution_source: { channel: 'messenger', vendor: 'telegram', actor: 'user_self',
        chat_session_id: 'messenger:telegram:1', turn_id: 't', user_id: 'owner' } },
    preflight_context: { tool_slug: tool, risk_tier: 'write', value_labels: LABELS, kind_grant: {
      channel: 'chat', actor: 'user_self', channel_session_id: 'chat:messenger:telegram:1', ingredient_slug: 'recued:tier1',
      operation_id: `${tool}:task`, risk_tier: 'write', name, ttl_ms: 3_600_000, max_uses: 100 } },
  } as unknown as Checkpoint,
  context: { raw_op: { op_id: tool }, tool_slug: tool, risk_tier: 'write' },
  item: { summary: tool, args_preview: args },
});
const tick = (n: number, id: string) => hold(n, 'work.update', { kind: 'task', id, done: true }, 'Change a task');

describe('D-343 — an approval in plain words for Telegram, Slack and email', () => {
  it('two tasks ticked off read as such, each by its name', () => {
    const ask = buildGatheredPreflightAsk([tick(1, 'a1'), tick(2, 'b2')]);
    expect(ask.message.plain?.title).toBe('Approve: Tick off 2 tasks');
    const text = ask.message.plain!.text;
    expect(text.split('\n').slice(0, 3)).toEqual(['The AI in your Telegram chat wants to tick off 2 tasks:', '  1. Call the plumber', '  2. Spanish lesson']);
    expect(text).toContain('so they wait for your yes.');
    expect(text).toContain('“Allow in this chat” lets its AI change tasks without asking for the next hour (up to 100), deciding what each is and who or what it is for.');
    // The owner's ruling of 2026-11-10 stays said.
    expect(text).toContain('deciding what each is and who or what it is for');
    expect(text.trimEnd().endsWith('Approve all 2?')).toBe(true);
    for (const raw of ['work.update', 'Technical', 'done: true', 'Done: true', 'Task:', 'share', 'chat turn', 'held']) expect(text).not.toContain(raw);
  });

  // 2026-12-23 — titled by the first of them, a dentist's visit was among "a weekly calendar event, 2 times".
  it('names a mix by what is true of each, on the card and in a message', () => {
    const at = Date.parse('2027-01-12T10:00:00Z');
    const event = (n: number, summary: string, more: Record<string, unknown> = {}) =>
      hold(n, 'calendar.create', { summary, start_at: at, end_at: at + 3_600_000, timezone: 'Europe/Madrid', ...more }, 'Add a calendar event');
    const football = event(1, 'Football', { repeat_weekly_on: ['tue'], repeat_until: '2027-04-02' });
    const mixed = buildGatheredPreflightAsk([football, event(2, 'Dentist')]).message;
    expect([mixed.title, mixed.plain!.title]).toEqual(['Approve: Add a calendar event, 2 actions', 'Approve: Add 2 calendar events']);
    expect(mixed.text.split('\n')[0]).toContain('add a calendar event 2 times');
    expect(mixed.plain!.text.split('\n')[0]).toBe('The AI in your Telegram chat wants to add 2 calendar events:');
    expect(buildGatheredPreflightAsk([football, football]).message.plain!.title).toBe('Approve: Add 2 weekly calendar events');
    const booking = (n: number, change: Record<string, unknown>) => hold(n, 'work.update', { kind: 'booking', id: 'a1', ...change }, 'Change a booking');
    expect(buildGatheredPreflightAsk([booking(1, { state: 'cancelled' }), booking(2, { starts_at: at })]).message.plain!.title).toBe('Approve: Change 2 bookings');
  });

  // 2026-12-23 — asked to tick one task off and move another, "Change 2 tasks: 1. Call the plumber" did not say which was ticked off;
  //   and of two tasks moved to one day, both had the first one's old date.
  it('says of each what the title does not, by its own call\'s names', () => {
    const named = (n: number, id: string, args: Record<string, unknown>, labels: Record<string, Record<string, string>>) => {
      const one = hold(n, 'work.update', { kind: 'task', id, ...args }, 'Change a task');
      return { ...one, checkpoint: { ...one.checkpoint, preflight_context: { ...one.checkpoint.preflight_context, value_labels: { ...LABELS, ...labels } } } as Checkpoint };
    };
    const moved = (n: number, id: string, was: string) => named(n, id, { due_at: 1 }, { due_at: { 1: `${was} → Fri 15 Jan` } });
    const lines = (...holds: GatheredHoldAsk[]) => buildGatheredPreflightAsk(holds).message.plain!.text.split('\n').slice(0, 3);
    expect(lines(tick(1, 'a1'), moved(2, 'b2', 'Tue 12 Jan')))
      .toEqual(['The AI in your Telegram chat wants to change 2 tasks:', '  1. Call the plumber · Done: Yes', '  2. Spanish lesson · Due: Tue 12 Jan → Fri 15 Jan']);
    const both = [moved(1, 'a1', 'Mon 11 Jan'), moved(2, 'b2', 'Tue 12 Jan')];
    expect(lines(...both).slice(1)).toEqual(['  1. Call the plumber · Due: Mon 11 Jan → Fri 15 Jan', '  2. Spanish lesson · Due: Tue 12 Jan → Fri 15 Jan']);
    expect(buildGatheredPreflightAsk(both).message.text).toMatch(/Mon 11 Jan → Fri 15 Jan[\s\S]*Tue 12 Jan → Fri 15 Jan/u);
    // One with no name of its own for a value is not given the first one's.
    const garage = (n: number, id: string, labels: Record<string, Record<string, string>>) => named(n, id, { place: 'Garage' }, labels);
    const places = [garage(1, 'a1', { place: { Garage: 'Shed → Garage' } }), garage(2, 'b2', {})];
    expect(lines(...places).slice(1)).toEqual(['  1. Call the plumber · Place: Shed → Garage', '  2. Spanish lesson · Place: Garage']);
    expect(buildGatheredPreflightAsk(places).message.text.match(/Shed → Garage/gu)).toHaveLength(1);
    // The people a call carries are named in every one.
    const guest = { '*': { 'mia@example.com': 'Mia <mia@example.com>' } };
    expect(lines(named(1, 'a1', { body: 'mia@example.com' }, guest), named(2, 'b2', { title: 'Call Mia' }, guest)).slice(1))
      .toEqual(['  1. Call the plumber · Details: Mia <mia@example.com>', '  2. Spanish lesson · New name: Call Mia']);
    // Within a value too.
    expect(lines(named(1, 'a1', { attributes: { holder: 'mia@example.com' } }, guest), named(2, 'b2', { title: 'Call Mia' }, guest))[1])
      .toBe('  1. Call the plumber · Attributes holder: Mia <mia@example.com>');
  });

  // 2026-12-23 — a schedule read "recipe_id: me/weekly", "mode: recurring", "cron_expression: 0 8 * * 1".
  it('a schedule says which recipe or request, and when, on one approval and on one for several', () => {
    const named = (n: number, tool: string, args: Record<string, unknown>, value_labels: Record<string, Record<string, string>>, name: string) => {
      const one = hold(n, tool, args, name);
      return { ...one, checkpoint: { ...one.checkpoint, preflight_context: { ...one.checkpoint.preflight_context, value_labels } } as unknown as Checkpoint };
    };
    const weekly = (n: number, recipe: string, name: string) => named(n, 'recipe.schedule', { recipe_id: recipe, mode: 'recurring', cron_expression: '0 8 * * 1' },
      { recipe_id: { [recipe]: name }, cron_expression: { '0 8 * * 1': 'Every Monday at 08:00' } }, 'Schedule a recipe');
    const said = (...holds: GatheredHoldAsk[]) => { const { title, text } = buildGatheredPreflightAsk(holds).message.plain!; return [title, ...text.split('\n').slice(0, 1 + holds.length * 2)]; };
    expect(said(weekly(1, 'me/weekly', 'Weekly report'), weekly(2, 'me/plants', 'Water the plants'))).toEqual(['Approve: Schedule 2 recipes',
      'The AI in your Telegram chat wants to schedule 2 recipes:', '  1. Weekly report · Runs: Every Monday at 08:00', '  2. Water the plants · Runs: Every Monday at 08:00', '', expect.any(String)]);
    const pause = (n: number, id: string, name: string) => named(n, 'schedule.pause', { schedule_id: id, expected_revision: 3 }, { schedule_id: { [id]: name } }, 'Pause a scheduled request');
    const paused = said(pause(1, 'ps_1', 'Morning summary, every weekday at 07:30'), pause(2, 'ps_2', 'Week ahead, every Sunday at 18:00'));
    expect(paused.slice(0, 4)).toEqual(['Approve: Pause 2 scheduled requests', 'The AI in your Telegram chat wants to pause 2 scheduled requests:',
      '  1. Morning summary, every weekday at 07:30', '  2. Week ahead, every Sunday at 18:00']);
    const one = weekly(1, 'me/weekly', 'Weekly report');
    const alone = buildPreflightAsk({ checkpoint: one.checkpoint, context: one.context }).message.plain!;
    expect(alone.title).toBe('Approve: Schedule a recipe');
    expect(alone.text.split('\n').slice(0, 3)).toEqual(['The AI in your Telegram chat wants to schedule a recipe:', '  Weekly report', '  Runs: Every Monday at 08:00']);
    for (const raw of ['0 8 * * 1', 'me/weekly', 'recurring', 'ps_1', 'revision']) expect(`${alone.text}${paused.join()}`).not.toContain(raw);
  });

  it('leaves the text the app\'s card reads as it was', () => {
    const ask = buildGatheredPreflightAsk([tick(1, 'a1'), tick(2, 'b2')]);
    expect(ask.message.title).toBe('Approve: Tick a task off, 2 actions');
    expect(ask.message.text).toContain('Technical: tool work.update.');
    expect(ask.options.map((option) => option.id)).toEqual(['approve', 'allow_kind', 'deny']);
  });

  it('one held call names its record, and other details keep their names', () => {
    const one = tick(1, 'a1');
    const plain = buildPreflightAsk({ checkpoint: one.checkpoint, context: one.context }).message.plain!;
    expect(plain.title).toBe('Approve: Tick a task off');
    expect(plain.text.split('\n').slice(0, 2)).toEqual(['The AI in your Telegram chat wants to tick a task off:', '  Call the plumber']);
    expect(plain.text).toContain('so it waits for your yes.');
    // D-343 (the owner's day audit, 2026-11-15) — the title asks and the buttons answer: no third "Approve?".
    expect(plain.text).not.toContain('Approve?');
    const add = buildGatheredPreflightAsk([hold(1, 'work.create', { kind: 'task', title: 'Call Ann' }, 'Add a task'),
      hold(2, 'work.create', { kind: 'task', title: 'Call Ben', due: '2026-11-15' }, 'Add a task')]).message.plain!;
    expect(add.text.split('\n').slice(0, 3)).toEqual(['The AI in your Telegram chat wants to add 2 tasks:', '  1. Call Ann', '  2. Call Ben · Due: 2026-11-15']);
  });

  it('a recipe\'s hold says its title, lists what it would do, and drops its technical line', () => {
    const send = (n: number): GatheredHoldAsk => ({
      checkpoint: { checkpoint_id: `cp-m${String(n)}`, run_id: `run-m${String(n)}`, gated_step_id: 'send', created_at: n,
        step_state: { send: { input: { to: [`guest${String(n)}@example.com`], subject: 'New time' } } },
        preflight_context: { tool_slug: 'mail-send', risk_tier: 'write', recipe_title: 'Send a composed email',
          value_labels: { to: { [`guest${String(n)}@example.com`]: `Guest ${String(n)}` } } } } as unknown as Checkpoint,
      context: { recipe_id: 'send-composed-mail', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write' },
      item: { summary: 'mail-send', args_preview: { to: [`guest${String(n)}@example.com`], subject: 'New time' } },
    });
    const ask = buildGatheredPreflightAsk([send(1), send(2), send(3)]);
    expect(ask.message.plain!.text.split('\n').slice(0, 5)).toEqual(['"Send a composed email" wants to go ahead 3 times:',
      '  For all 3: Subject: New time', '  1. To: Guest 1', '  2. To: Guest 2', '  3. To: Guest 3']);
    expect(ask.message.plain!.text).toContain('These change data outside Recued, so they wait for your yes.');
    for (const raw of ['Technical', 'send-composed-mail', 'chat turn', 'held']) expect(ask.message.plain!.text).not.toContain(raw);
    // The card's text keeps its technical line.
    expect(ask.message.text).toContain('Technical: recipe send-composed-mail, step send, action mail-send.');
  });

  it('an agent\'s call names a built-in operation as the Grant switches page does, a pack\'s in the words of its id', () => {
    const agent = (op: string, operation: string) => buildPreflightAsk({
      checkpoint: { checkpoint_id: 'cr', run_id: 'rr', step_state: {}, created_at: 1, raw_op: { op_id: op, catalog_slug: 'x', operation,
        connection_name: '', op_args: {}, execution_source: { channel: 'mcp', actor: 'contracted_user', agent_id: 'a', tool_call_id: 'c',
          mcp_token_id: 't', contract_id: 'k' }, risk_tier: 'write', arg_shape_hash: 'h', canonical_payload_hash: 'p', correlation_id: 'c' } } as unknown as Checkpoint,
      context: { raw_op: { op_id: op }, tool_slug: op, risk_tier: 'write' } }).message;
    const mail = agent('core.mail.send', 'core.mail.send');
    // The card's text: the name in words too, and the exact id on its technical line.
    expect(mail.text.split('\n').slice(0, 3)).toEqual(['An AI agent wants to run “Send an email”.',
      'Write actions change data outside Recued, so Recued held it for you.', 'Technical: action core.mail.send.']);
    expect(mail.plain).toMatchObject({ title: 'Approve: Send an email' });
    expect(mail.plain!.text.split('\n')[0]).toBe('An AI agent wants to send an email.');
    const deal = agent('acme.crm-pack.deal.create', 'deal.create');
    expect(deal.title).toBe('Approve: Create deal · CRM');
    expect(deal.text.split('\n')[2]).toBe('Technical: action acme.crm-pack.deal.create.');
    expect(deal.plain!.title).toBe('Approve: Create deal · CRM');
    expect(deal.plain!.text.split('\n')[0]).toBe('An AI agent wants to use “Create deal · CRM”.');
    expect(JSON.stringify(deal.plain)).not.toContain('deal.create');
  });

  it("D-418 — an MCP server's tool goes by its own name and its connection, never by the code in its id", async () => {
    const op_id = `recued-local.mcp-${'0a'.repeat(16)}.delete_note_fc042932`;
    const held = {
      checkpoint: { checkpoint_id: 'cm', run_id: 'rm', step_state: {}, created_at: 1, preflight_context: {}, raw_op: { op_id,
        catalog_slug: 'x', operation: 'delete_note_fc042932', connection_name: 'notes', op_args: {}, risk_tier: 'write',
        execution_source: { channel: 'mcp', actor: 'contracted_user' } } } as unknown as Checkpoint,
      context: { raw_op: { op_id }, tool_slug: 'delete_note_fc042932', connection_name: 'notes', risk_tier: 'write',
        session_grant: { ttl_ms: 3_600_000, max_uses: 5, grant_mode: 'raw_op' } as never },
    };
    const { message } = buildPreflightAsk(held);
    expect(message.title).toBe('Approve: delete_note on notes');
    expect(message.text.split('\n')[0]).toBe('An AI agent wants to run delete_note on notes.');
    expect(message.text).toContain("'Allow this session' lets delete_note run up to 5 more times");
    expect(message.plain!.title).toBe('Approve: delete_note on notes');
    expect(message.plain!.text.split('\n')[0]).toBe('An AI agent wants to use “delete_note” on notes.');
    expect(JSON.stringify(message)).not.toMatch(/mcp-|fc042932/);
    // The notice of a hold, which asks nothing, names it the same way.
    const notify = vi.fn(async (_notice: { title?: string; text: string }) => undefined);
    await raisePreflightNotify({ notify } as never, held);
    expect(notify.mock.calls[0]![0].title).toBe('Waiting for you: delete_note on notes');
    expect(notify.mock.calls[0]![0].text.split('\n')[0]).toBe('An AI agent asked to run delete_note on notes.');
    // A recipe's step on it keeps the whole id, on its technical line.
    const step = buildPreflightAsk({
      checkpoint: { ...held.checkpoint, raw_op: undefined, preflight_context: { recipe_title: 'Tidy notes' } } as unknown as Checkpoint,
      context: { recipe_id: 'tidy', gated_step_id: 's', tool_slug: op_id, connection_name: 'notes', risk_tier: 'write' },
    }).message.text.split('\n');
    expect(step[2]).toBe(`Technical: recipe tidy, step s, action ${op_id} on notes.`);
  });

  it('counts the kinds a title names, and only whole ones', () => {
    expect(tier1CallsTitle('Add a thing you own', 3)).toBe('Add 3 things you own');
    expect(tier1CallsTitle('Mark a booking completed', 2)).toBe('Mark 2 bookings completed');
    expect(tier1CallsTitle('Stop an occasion’s reminders', 2)).toBe('Stop an occasion’s reminders, 2 times');
    expect(tier1CallsTitle('Record your day · Sat 14 Nov', 2)).toBe('Record your day · Sat 14 Nov, 2 times');
    expect(tier1CallsTitle('Add a task', 1)).toBe('Add a task');
    expect(tier1KindsPhrase('Send an email')).toBe('Send an email');
  });
});
