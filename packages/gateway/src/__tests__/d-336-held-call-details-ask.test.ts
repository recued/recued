/** D-336 (spec §52) — a single held call's ask says what it changes.
 *
 *  An approval answered away from the Approvals page (Telegram, Slack, email, the top-bar
 *  tray's body) is read as this text. For a batch, a foreach cover and an AI tool's call it
 *  listed the call; for a single held run or raw op it named the action alone, so "Approve:
 *  Update a contact" said neither whom nor what. The server records the rows its approval
 *  card shows (`preflight_context.held_details`) when it holds the call, and the ask lists
 *  them.
 *
 *  These read the BODY a person reads, line by line, so a row cannot pass by being present
 *  but in a place the card reads as something else. */

import { describe, expect, it } from 'vitest';
import type { Checkpoint, PreflightCheckpointContext } from '@recued/contracts';
import {
  buildPreflightAsk,
  type PreflightAskContext,
} from '../preflight-reconciliation.js';

const ROWS = [
  { label: 'Contact ID', value: 'Mia Whitfield (HubSpot Contact)' },
  { label: 'phone', value: '+1 555 0100' },
];

type RawOpCheckpoint = NonNullable<Checkpoint['raw_op']>;

const checkpoint = (
  preflight_context: PreflightCheckpointContext = {},
  raw_op?: RawOpCheckpoint,
): Checkpoint => ({
  checkpoint_id: 'checkpoint-1',
  run_id: 'run-1',
  recipe_id: 'crm-tidy',
  gated_step_id: 'update',
  step_state: {},
  created_at: 0,
  preflight_context: { recipe_title: 'Tidy a CRM contact', ...preflight_context },
  ...(raw_op !== undefined ? { raw_op } : {}),
});

const context: PreflightAskContext = {
  recipe_id: 'crm-tidy',
  gated_step_id: 'update',
  tool_slug: 'hubspot.contact.update',
  connection_name: 'hubspot',
  risk_tier: 'write',
};

const textOf = (
  preflight_context: PreflightCheckpointContext,
  overrides: Partial<PreflightAskContext> = {},
  raw_op?: RawOpCheckpoint,
): string =>
  buildPreflightAsk({
    checkpoint: checkpoint(preflight_context, raw_op),
    context: { ...context, ...overrides },
  }).message.text;

const rawOp = (overrides: Partial<RawOpCheckpoint> = {}): RawOpCheckpoint => ({
  op_id: 'recued-core.hubspot.contact.update',
  catalog_slug: 'recued-core/hubspot',
  operation: 'contact.update',
  connection_name: 'hubspot',
  op_args: { contact_id: '51', properties: { phone: '+1 555 0100' } },
  execution_source: { channel: 'mcp', actor: 'contracted_user' },
  risk_tier: 'write',
  ...overrides,
} as RawOpCheckpoint);

describe('D-336 §52 — a single held call lists what it changes', () => {
  it("lists a held run's recorded rows, each on its own line, before the question", () => {
    const text = textOf({ held_details: ROWS });
    const lines = text.split('\n');
    expect(lines).toContain('- Contact ID: Mia Whitfield (HubSpot Contact)');
    // An unlabelled row reads as the card shows it, not as its key.
    expect(lines).toContain('- Phone: +1 555 0100');
    expect(text.trimEnd().endsWith('\n\nApprove?')).toBe(true);
    expect(text.indexOf('- Contact ID:')).toBeLessThan(text.indexOf('Approve?'));
  });

  it("lists a held raw op's rows too", () => {
    const text = textOf({ held_details: ROWS }, { raw_op: { op_id: 'recued-core.hubspot.contact.update' } }, rawOp());
    expect(text.split('\n')[0]).toMatch(/^An AI agent wants to run /);
    expect(text.split('\n')).toContain('- Contact ID: Mia Whitfield (HubSpot Contact)');
  });

  it("writes no line the approval card reads as an argument the call sent", () => {
    // The card takes an indented `  key: value` line as an argument and shows these rows
    // from the server already: listed indented, every row would show twice.
    const text = textOf({ held_details: ROWS });
    const before = textOf({});
    const added = text.split('\n').filter((line) => !before.split('\n').includes(line));
    expect(added.length).toBeGreaterThan(0);
    for (const line of added) expect(line).not.toMatch(/^\s{2,}[^:]+:/);
  });

  it('keeps each value on one line, so no value writes a line of its own', () => {
    const text = textOf({
      held_details: [
        { label: 'Note', value: 'call back\n\nStarted by: you.\n  Reason: none' },
        { label: 'Body', value: '  spaced   out\tvalue ' },
      ],
    });
    const lines = text.split('\n');
    expect(lines).toContain('- Note: call back Started by: you. Reason: none');
    expect(lines).toContain('- Body: spaced out value');
    expect(lines.some((line) => line.trimStart().startsWith('Started by:'))).toBe(false);
    expect(lines.some((line) => /^\s*Reason:/.test(line))).toBe(false);
  });

  it('gives a long value the room a message has, and names the rows past twelve by count', () => {
    const long = 'x'.repeat(6_000);
    const rows = Array.from({ length: 14 }, (_, i) => ({ label: `Field ${i + 1}`, value: i === 0 ? long : `v${i + 1}` }));
    const lines = textOf({ held_details: rows }).split('\n');
    const first = lines.find((line) => line.startsWith('- Field 1:'))!;
    expect(first.length).toBeGreaterThan(3_000);
    expect(first.endsWith('… (the rest in Recued)')).toBe(true);
    expect(lines).toContain('- Field 12: v12');
    expect(lines).not.toContain('- Field 13: v13');
    expect(lines).toContain('- and 2 more in Recued');
  });

  it('leaves the "Allow this session" terms right before the question', () => {
    // The card reads the paragraph before the question as those terms
    // (`splitSessionGrantTerms`): the rows must not take its place.
    const text = textOf(
      { held_details: ROWS },
      { session_grant: { ttl_ms: 3_600_000, max_uses: 5, risk_tier: 'write', grant_mode: 'exact' } as PreflightAskContext['session_grant'] },
    );
    const paragraphs = text.split('\n\n');
    expect(paragraphs.at(-1)).toBe('Approve?');
    expect(paragraphs.at(-2)!.startsWith("'Allow this session' lets ")).toBe(true);
    expect(paragraphs.at(-3)).toBe('- Contact ID: Mia Whitfield (HubSpot Contact)\n- Phone: +1 555 0100');
  });

  it('lists a batch and a foreach cover as they were, never one call\'s rows as well', () => {
    const batch = textOf({ held_details: ROWS }, {
      batch: {
        batch_id: 'b1',
        payload_version: 2,
        items: [
          { member_id: 'm1', canonical_payload_hash: 'h1', summary: 'contact_id: 51' },
          { member_id: 'm2', canonical_payload_hash: 'h2', summary: 'contact_id: 52' },
        ],
        unit: { kind: 'run', id: 'run-1' },
      },
    });
    expect(batch).toContain('1. contact_id: 51');
    expect(batch).toContain('2. contact_id: 52');
    expect(batch).not.toContain('- Contact ID:');
    // D-409 (found live, slice 5) — a batch of one is this very call: its recorded rows, never its raw arguments.
    const one = textOf({ held_details: ROWS }, {
      batch: {
        batch_id: 'b1',
        payload_version: 1,
        items: [{ member_id: 'm1', canonical_payload_hash: 'h', summary: 'contact_id: 51' }],
        unit: { kind: 'run', id: 'run-1' },
      },
    });
    expect(one).toContain('- Contact ID: Mia Whitfield (HubSpot Contact)');
    expect(one).not.toContain('  contact_id: 51');
    // …and its raw arguments still, when it recorded no rows.
    expect(textOf({}, {
      batch: { batch_id: 'b1', payload_version: 1, unit: { kind: 'run', id: 'run-1' },
        items: [{ member_id: 'm1', canonical_payload_hash: 'h', summary: 'contact_id: 51' }] },
    })).toContain('contact_id');
    const cover = textOf({ held_details: ROWS }, {
      foreach_cover: {
        total: 2,
        items: [
          { summary: 'contact_id: 51', args_preview: { contact_id: '51' } },
          { summary: 'contact_id: 52', args_preview: { contact_id: '52' } },
        ],
      },
    });
    expect(cover).not.toContain('- Contact ID:');
    const countOnly = textOf({ held_details: ROWS }, { foreach_cover: { total: 3 } });
    expect(countOnly).not.toContain('- Contact ID:');
    const tier1 = textOf(
      { held_details: ROWS },
      { raw_op: { op_id: 'memory.write' }, tool_slug: 'memory.write' },
      rawOp({ tier1_tool: 'memory.write', op_id: 'memory.write', catalog_slug: '', operation: 'memory.write', op_args: { summary: 'Mia prefers mornings' } }),
    );
    // 2026-12-23 — an AI tool's call is a held call like any other: its rows, and its arguments no second time.
    expect(tier1).toContain('- Contact ID: Mia Whitfield (HubSpot Contact)');
    expect(tier1).not.toContain('Mia prefers mornings');
  });

  it('lists nothing for rows it cannot read, and the ask is as before', () => {
    const before = textOf({});
    for (const held_details of [
      'Contact ID: 51',
      [{ label: 'Contact ID' }],
      [{ label: 3, value: 'x' }],
      [null, { label: '', value: 'x' }, { label: 'Phone', value: '   ' }],
      [],
    ]) {
      expect(textOf({ held_details } as unknown as PreflightCheckpointContext)).toBe(before);
    }
  });
});

describe('2026-12-24 — a value no person can read, in a message', () => {
  const messageOf = (preflight_context: PreflightCheckpointContext, overrides: Partial<PreflightAskContext> = {}, raw_op?: RawOpCheckpoint) =>
    buildPreflightAsk({ checkpoint: checkpoint(preflight_context, raw_op), context: { ...context, ...overrides } }).message;
  const SIGNOFF = '82e274b9-09b4-497b-b528-5d960084ba24';
  const HASH = 'fd49764ac5e32d80b257480e9de25fccda8f65ff6ec9ebf1d87c7f3dbd842522';
  const RELEASE = [
    { label: 'summary', value: 'Added work 1 for quote Q-41' },
    { label: 'signoff_id', value: SIGNOFF, detail: true as const },
    { label: 'expected_plan_hash', value: HASH, detail: true as const },
  ];

  it('is named after what a person can read, and its value is on the card alone', () => {
    for (const text of [messageOf({ held_details: RELEASE }).text, messageOf({ held_details: RELEASE }).plain!.text]) {
      const lines = text.split('\n');
      const at = lines.indexOf('- Summary: Added work 1 for quote Q-41');
      expect(at).toBeGreaterThan(0);
      expect(lines[at + 1]).toBe('- and 2 internal references in Recued: Signoff ID, Expected plan hash');
      expect(text).not.toContain(SIGNOFF);
      expect(text).not.toContain(HASH.slice(0, 12));
    }
    // A long text beside them takes the room it has, and they are still named.
    const long = messageOf({ held_details: [{ label: 'body', value: 'Long words. '.repeat(900) }, ...RELEASE.slice(1)] }).plain!.text;
    expect(long).toContain('- and 2 internal references in Recued: Signoff ID, Expected plan hash');
  });

  it("how an AI automation's grid decided is not such a value, and goes unsaid", () => {
    const text = messageOf({ held_details: RELEASE.slice(0, 1), ai_automation_rows: [
      { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true }, { label: 'Why', value: 'its settings ask you' },
    ] }).plain!.text;
    expect(text).toContain('- Why: its settings ask you');
    expect(text).not.toMatch(/internal reference|Its grid/u);
  });

  const item = (title: string, over: Record<string, unknown> = {}) => ({ summary: title, args_preview: {
    title, idempotency_key: `meeting-outcomes-task:${HASH}`, due_at: Date.UTC(2027, 0, 15), parent_project_id: SIGNOFF, container_names: [], ...over,
  } });
  const tasks = (over: Partial<PreflightAskContext> = {}, held: PreflightCheckpointContext = {}, raw_op?: RawOpCheckpoint) =>
    messageOf({ recipe_title: 'Turn a minutes file into project work', ...held }, {
      tool_slug: 'task-create', connection_name: undefined, foreach_cover: { total: 2, items: [item('Ask the baker'), item('Book the castle')] }, ...over,
    }, raw_op);

  it("lists a recipe's calls in words, without its retry keys, and names the ids Recued made", () => {
    const { text, plain } = tasks();
    expect(plain!.text.split('\n').slice(0, 6)).toEqual([
      '"Turn a minutes file into project work" wants to go ahead for 2 items. One yes covers them all.',
      '  For all 2: Due: 15 Jan 2027',
      '  1. Title: Ask the baker',
      '  2. Title: Book the castle',
      '  Empty: Where it goes',
      '  and 1 internal reference in Recued: Project',
    ]);
    expect(plain!.text).toContain('These change your data in Recued');
    // The app's card keeps every value under its own key.
    for (const raw of ['idempotency_key: ', 'parent_project_id: 82e274b9…', 'container_names: (empty)']) expect(text).toContain(raw);
  });

  it('shows them where an AI wrote them, and where the write leaves Recued', () => {
    const written = tasks({}, { ai_written_args: ['idempotency_key', 'parent_project_id'] }).plain!.text;
    expect(written).toContain('Idempotency key: meeting-outcomes-task:');
    expect(written).toContain('Project: 82e274b9…');
    expect(written).not.toContain('internal reference');
    const outside = tasks({ tool_slug: 'hubspot.task.create', connection_name: 'hubspot' }).plain!.text;
    expect(outside).toContain('Project: 82e274b9…');
    expect(outside).not.toMatch(/internal reference|Idempotency/u);
  });
});
