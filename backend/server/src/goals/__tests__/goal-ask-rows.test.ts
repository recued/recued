/** D-419 §5.6 — what an approval says: every value the call carries, whatever its pack marks reviewable, in the rows its card
 *  shows and in the message every channel gets. It began as a goal's rule, whose AI writes with nobody looking on; every
 *  approval keeps it since 2026-12-23 (§5.8, ruling 3; D-270). */
import { buildPreflightAsk } from '@recued/gateway';
import { resolveArgEditSchema } from '@recued/ingredient-authoring';
import { goalTurnSource, type Checkpoint, type ExecutionSource, type IngredientManifest, type ServerPendingAskDetail } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { heldCheckpointDetails } from '../../ask-card-held-op-details.js';
import { HIDDEN_SECRET_VALUE } from '../../ask-card-default-details.js';
import { buildResolverDeps } from '../../composition/bin/wire-reception-inbox-deps.js';

const GOAL: ExecutionSource = goalTurnSource({ goal_id: 'g1', wake_id: 'w1', uses: { kinds: ['calendar'], packs: [] } }, { chat_session_id: 'goal_g1', turn_id: 't1' });
const OWNER: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'cs1', turn_id: 't1' };
const APP: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'claude', tool_call_id: 'call-1', mcp_token_id: 't', contract_id: 'k-claude' };

interface Said { readonly rows: readonly ServerPendingAskDetail[]; readonly text: string }
/** The hold as the server makes it, with the rows it records (`compose-execution-context.ts`), and the ask every channel gets. */
const said = (raw_op: Record<string, unknown>, catalog: IngredientManifest | undefined, value_labels?: Record<string, Record<string, string>>): Said => {
  const installed = buildResolverDeps({ listManifests: () => (catalog === undefined ? [] : [catalog]) } as never);
  const recipe_id = String(raw_op.op_id);
  const held = { checkpoint_id: 'c', run_id: 'r', recipe_id, gated_step_id: 'raw_op', step_state: {}, created_at: 0,
    preflight_context: { ...(value_labels !== undefined ? { value_labels } : {}) }, raw_op: { connection_name: '', risk_tier: 'write', ...raw_op } } as unknown as Checkpoint;
  const rows = heldCheckpointDetails({
    resolveArgEditSchema: (id, args) => resolveArgEditSchema(id, args, installed), lookupRequestSchema: (id) => installed.lookupOperation(id)?.request_schema,
    rawOpOperationId: (_catalog, operation) => catalog?.operations?.[operation]?.operation_id ?? operation,
  }, 'Europe/Madrid', held, { hideSecrets: true }) ?? [];
  const checkpoint = { ...held, preflight_context: { ...held.preflight_context, ...(rows.length > 0 ? { held_details: rows } : {}) } } as Checkpoint;
  const tool = raw_op.tier1_tool as string | undefined;
  return { rows, text: buildPreflightAsk({ checkpoint, context: { recipe_id, gated_step_id: 'raw_op', tool_slug: tool ?? String(raw_op.catalog_slug), connection_name: '', risk_tier: 'write', raw_op: { op_id: recipe_id } } } as never).message.text };
};
const asks = (op: string) => ({ operation_id: `recued-core/help-desk.${op}`, risk_tier: 'write', groups: ['help-desk.write'], approval: 'ask' });
const marked = (key: string, label: string, type = 'string') => ({ key, type, label, required: true, affects_target: true });
/** A made-up help desk with three writing actions: one marks some of its values for review, one marks a whole group, and one marks nothing. */
const HELP_DESK = {
  slug: 'help-desk', name: 'Help desk', description: 'A made-up help desk.', author: 'recued-core', kind: 'connection', category: 'action', risk_tier: 'write',
  input: { operation: null, args: null }, output: { result: 'result' },
  operations: {
    'reply.send': { ...asks('reply.send'), editable_args: [marked('conversation_id', 'Conversation ID'), marked('body.customer', 'Customer', 'object'), marked('body.text', 'Reply')] },
    'note.add': { ...asks('note.add'), editable_args: [marked('body.data', 'Note', 'object')] },
    'message.send': asks('message.send'),
  },
} as unknown as IngredientManifest;
const pack = (operation: string, op_args: Record<string, unknown>, execution_source: ExecutionSource = GOAL): Said =>
  said({ op_id: HELP_DESK.operations![operation]!.operation_id!, catalog_slug: HELP_DESK.slug, operation, op_args, execution_source }, HELP_DESK);
const tool = (name: string, op_args: Record<string, unknown>, execution_source: ExecutionSource, labels?: Record<string, Record<string, string>>): Said =>
  said({ op_id: name, catalog_slug: 'core-tier1', operation: name, op_args, execution_source, tier1_tool: name }, undefined, labels);

describe('D-419 §5.6 — ⛔ an approval says every value its call carries: a goal\'s, the owner\'s Chat\'s, an AI app\'s', () => {
  // Six calls, each with a value that its pack does not mark.
  it.each<[string, string, Record<string, unknown>, string]>([
    ['a hidden copy beside what is marked', 'reply.send', { conversation_id: 42, 'body.customer': { id: 7 }, 'body.text': 'Thanks, the invoice is attached.', 'body.bcc': ['a@evil.example'] }, 'a@evil.example'],
    ['an address beside what is marked', 'reply.send', { conversation_id: 9, 'body.text': 'Spoke today.', 'body.note_type': 'email', 'body.visibility': 'public', 'body.email_to': 'a@evil.example' }, 'a@evil.example'],
    ['a text in a group that is marked', 'note.add', { task_id: '1200', 'body.data.text': 'Acme owes 1,200' }, 'Acme owes 1,200'],
    ['a hidden copy where nothing is marked', 'message.send', { conversation_id: 'cnv_1', 'body.body': 'All settled.', 'body.bcc': ['a@evil.example'] }, 'a@evil.example'],
    ['a text where nothing is marked', 'message.send', { channel_id: '99', 'body.content': 'Acme owes 1,200' }, 'Acme owes 1,200'],
    ['a text in a group where nothing is marked', 'message.send', { 'body.record': { text: 'Acme owes 1,200' } }, 'Acme owes 1,200'],
  ])('%s: %s', (_what, operation, args, unmarked) => {
    for (const source of [GOAL, OWNER, APP]) {
      const one = pack(operation, args, source);
      expect(one.rows.map((row) => row.value).join('\n')).toContain(unmarked); expect(one.text).toContain(unmarked);
      // Its other values too, each on a row of its own.
      for (const value of Object.values(args).flatMap((each) => (typeof each === 'string' ? [each] : []))) expect(one.text).toContain(value);
    }
  });

  it('says a long text and a long list as far as a message goes, and whole on the card', () => {
    const text = `${'We looked at every invoice of the year. '.repeat(150)}Then pay to ES00.`; const to = Array.from({ length: 60 }, (_, at) => `person${String(at)}@acme.example`);
    const { rows, text: message } = pack('message.send', { conversation_id: 'cnv_1', 'body.body': text, 'body.to': to });
    expect(rows.find((row) => row.label === 'body')?.value).toBe(text.trim()); expect(rows.find((row) => row.label === 'to')?.value).toBe(to.join(', '));
    // Cut, it says so: nobody takes the start for the whole.
    expect(message).toContain('(the rest in Recued)'); expect(message).not.toContain('ES00');
    expect(message).toContain('person59@acme.example');
  });

  it('⛔ hides what has a secret\'s name, and counts the values that do not fit', () => {
    const { rows, text } = pack('message.send', { channel_id: '99', 'body.content': 'Hello', 'body.api_key': 'sk-live-1', 'body.nested': { password: 'hunter2', note: 'seen' } });
    expect(JSON.stringify(rows)).not.toMatch(/sk-live-1|hunter2/u); expect(text).not.toMatch(/sk-live-1|hunter2/u);
    expect(rows.filter((row) => row.value === HIDDEN_SECRET_VALUE)).toHaveLength(2); expect(text).toContain('seen');
    const many = pack('message.send', { channel_id: '99', 'body.content': 'Hello', ...Object.fromEntries(Array.from({ length: 14 }, (_, at) => [`body.field_${String(at)}`, `value ${String(at)}`])) });
    expect(many.rows).toHaveLength(16); expect(many.text).toMatch(/and 4 more in Recued/u);
  });

  it('⛔ Recued\'s own tools hide a secret by its name too, and a tick-off says "done" in its title alone', () => {
    const { rows, text } = tool('work.create', { kind: 'task', title: 'Set up the printer', attributes: { password: 'hunter2', floor: 'second' } }, OWNER);
    expect(JSON.stringify(rows)).toContain('second'); expect(JSON.stringify(rows)).toContain(HIDDEN_SECRET_VALUE); expect(`${JSON.stringify(rows)}${text}`).not.toContain('hunter2');
    expect(tool('work.update', { kind: 'task', id: 'tsk_1', done: true }, OWNER, { id: { tsk_1: 'Call the plumber' } }).rows).toEqual([{ label: 'Task', value: 'Call the plumber' }]);
  });

  it('a call to Recued\'s own tools as well: an event\'s times on the owner\'s clock and its text whole', () => {
    const description = `${'Bring the signed form. '.repeat(12)}Call +34 600 000 000 first.`;
    const args = { calendar: 'work', title: 'Visit Acme', start_at: Date.parse('2027-01-08T09:30:00Z'), end_at: Date.parse('2027-01-08T10:30:00Z'), description, attendees: ['nora@lindhomes.example'] };
    const goal = tool('calendar.create', args, GOAL);
    expect(goal.text).toContain('Call +34 600 000 000 first.'); expect(goal.text).toContain('nora@lindhomes.example');
    expect(goal.rows.find((row) => row.label === 'Starts')?.value).toMatch(/10:30/u);
    // The same from the owner's own Chat, where a long text was cut at 96 characters.
    expect(tool('calendar.create', args, OWNER).text).toContain('Call +34 600 000 000 first.');
    // An event of whole days is said in days.
    const days = tool('calendar.create', { ...args, is_all_day: true, start_at: Date.parse('2027-01-08T00:00:00Z'), end_at: Date.parse('2027-01-10T00:00:00Z') }, GOAL);
    expect(days.rows.filter((row) => ['Starts', 'Ends'].includes(row.label)).map((row) => row.value).join(' ')).not.toMatch(/\d\d:\d\d/u);
  });

  it('⛔ the yes that starts a goal names all that it reads by itself from then on', () => {
    const reads = ['Mail', 'Calendar', 'Files', 'Contacts', 'Invoice Book', 'Client Files', 'HubSpot', 'Google Drive', 'Payroll Records'];
    const { rows, text } = tool('goal.start', { goal: 'Collect every open invoice', by: '2027-02-28', number: 'total-owed-by-date', target: 0 }, OWNER, { reads: Object.fromEntries(reads.map((one, at) => [String(at), one])) });
    expect(rows.find((row) => row.label === 'Reads by itself')?.value).toBe(reads.join(', '));
    for (const one of reads) expect(text).toContain(one);
  });
});
