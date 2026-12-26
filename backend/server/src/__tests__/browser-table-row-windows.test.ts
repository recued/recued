// 2026-12-21 — a table capture cut short carries the Act step that reads its next rows (`next_from` from a Bridge with
// `table_row_windows`), and a read from there is a window of the table: never the whole of it, and refused when the
// Bridge answered from the table's top instead. Bench AR64: the row asked for sat past the first 500 rows, and the
// capture offered no way to reach it.
import { describe, expect, it, vi } from 'vitest';
import { bridgeRunsCommand, parseBrowserActSteps, type BridgeCapabilityProfile, type BridgeResult, type StepMeta } from '@recued/contracts';
import type { ResolvedCall } from '@recued/ingredients';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { createBrowserDataStore } from '../bridges/browser-data-store.js';
import { createPageReadStore } from '../bridges/page-outline.js';
import { browserStepCommands } from '../bridges/browser-step-commands.js';
import type { BridgeDispatcher, DispatchRequest } from '../bridges/dispatcher.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { browserAgentGuidance } from '../browser-agent-guidance.js';

const PAGE = '8:DATA';
const url = 'https://example.com/boxes';
const manifests = { get: (slug: string) => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null };

const harness = (output: (request: DispatchRequest) => Record<string, unknown>) => {
  const dispatch = vi.fn<BridgeDispatcher['dispatch']>(async request => ({ kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
    result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.10', idempotency_key_seen: false, status: 'ok',
      outputs: output(request) } as BridgeResult }));
  const adapter = createBridgeDomAdapter({ manifests, data: createBrowserDataStore(), pageReads: createPageReadStore(),
    getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
  let turn = 0;
  const batch = (steps: readonly unknown[]) => {
    turn++;
    const execution_source = { channel: 'chat' as const, actor: 'user_self' as const, user_id: 'u1', chat_session_id: 'chat-a', turn_id: String(turn) };
    const resolved: ResolvedCall = { slug: 'dom-act', input: { target: '*://*/*', page: PAGE, steps }, risk_tier: 'write', output: {},
      stepMeta: { run_id: `run-${turn}`, recipe_id: 'browser', step_id: 'act', execution_source } as StepMeta };
    return adapter(resolved) as Promise<Record<string, any>>;
  };
  return { batch, dispatch };
};

/** What a Bridge answers: `count` boxes after `from`, and where the next ones start when there are more. */
const boxes = (from: number | undefined, count: number, more: boolean) => ({ page: PAGE, url, title: 'Archive boxes',
  columns: ['Box', 'Code'],
  rows: Array.from({ length: count }, (_, i) => [`Box ${(from ?? 0) + i + 1}`, `RQ-${1001 + (from ?? 0) + i}`]),
  truncated: more, ...(from !== undefined ? { from } : {}), ...(more ? { next_from: (from ?? 0) + count } : {}) });
const guideOf = (result: unknown) => browserAgentGuidance({ recipe_id: 'act-on-web-page', success: true,
  output: { render: [{ type: 'json', data: result }] } });

describe('a table capture cut short, and a read of its next rows', () => {
  it('answers the step to the next rows, naming the table the step named', async () => {
    const h = harness(() => boxes(undefined, 3, true));
    const result = await h.batch([{ do: 'table', selector: '#boxes' }]);
    const sent = h.dispatch.mock.calls[0]![0];
    expect(sent.args).not.toHaveProperty('table_from');
    expect(sent.expects_output_keys).toEqual(expect.arrayContaining(['from', 'next_from']));
    const table = result.tabs[0].reads[0].table;
    expect(table).toMatchObject({ truncated: true, data_source_complete: false,
      next_step: { do: 'table', page: PAGE, selector: '#boxes', from: 3 }, continuation_note: expect.stringContaining('next_step') });
    expect(table).not.toHaveProperty('next_from');
    expect(parseBrowserActSteps([table.next_step]).ok).toBe(true);
  });

  it('reads from the row offset, as a window that is never the whole table', async () => {
    const h = harness(request => boxes(Number(request.args.table_from), 2, false));
    const result = await h.batch([{ do: 'table', from: 3 }]);
    expect(h.dispatch.mock.calls[0]![0].args).toMatchObject({ table_from: 3 });
    const table = result.tabs[0].reads[0].table;
    expect(table).toMatchObject({ from: 3, truncated: false, data_source_complete: false,
      rows: [['Box 4', 'RQ-1004'], ['Box 5', 'RQ-1005']] });
    expect(table).not.toHaveProperty('next_step');
    // 0 skips nothing: the plain read an older Bridge runs.
    const plain = harness(() => boxes(undefined, 2, false));
    await plain.batch([{ do: 'table', from: 0 }]);
    expect(plain.dispatch.mock.calls[0]![0].args).not.toHaveProperty('table_from');
  });

  it('refuses a read from an offset that the Bridge answered from the table\'s top', async () => {
    const h = harness(() => boxes(undefined, 3, false));
    await expect(h.batch([{ do: 'table', from: 3 }])).rejects.toThrow('did not read this table from row 4');
  });

  it('offers the next rows when a filter matched none of a cut capture\'s rows, beside the step it keeps', async () => {
    const h = harness(() => boxes(undefined, 3, true));
    const result = await h.batch([{ do: 'table' },
      { do: 'data', source: 'latest', pipeline: [{ transform: 'filter', field: 'Code', operator: 'equal', value: 'RQ-2517' }] }]);
    expect(result.tabs[0].reads[0].table).toMatchObject({ next_step: { do: 'table', page: PAGE, from: 3 } });
    expect(result.tabs[0].reads[1].data).toMatchObject({ source_complete: false, value: [],
      capture_next: { do: 'table', page: PAGE, from: 3 } });
    const guide = guideOf(result);
    expect(JSON.stringify(guide).length).toBeLessThanOrEqual(1_800);
    const options = guide!.options as Array<{ kind: string; step: unknown }>;
    expect(options.map(option => option.kind).slice(0, 2)).toEqual(['find_past_capture', 'next_rows']);
    expect(options[1]).toEqual({ kind: 'next_rows', when: expect.stringContaining('next rows'), step: { do: 'table', page: PAGE, from: 3 } });
    expect(parseBrowserActSteps([options[1]!.step]).ok).toBe(true);
  });

  it('offers no next rows for the last window, or for a filter that matched', async () => {
    for (const [answer, value] of [[boxes(3, 2, false), 'RQ-2517'], [boxes(undefined, 3, true), 'RQ-1002']] as const) {
      const h = harness(() => answer);
      const result = await h.batch([{ do: 'table', ...(answer.from ? { from: answer.from } : {}) },
        { do: 'data', source: 'latest', pipeline: [{ transform: 'filter', field: 'Code', operator: 'equal', value }] }]);
      expect(result.tabs[0].reads[1].data).not.toHaveProperty('capture_next');
      expect(((guideOf(result)?.options ?? []) as Array<{ kind: string }>).map(option => option.kind)).not.toContain('next_rows');
    }
  });
});

describe('which Bridge is sent a row offset', () => {
  const profile = (table_row_windows?: boolean) => ({ supported_actions: ['read_table', 'describe'],
    ...(table_row_windows === undefined ? {} : { table_row_windows }) }) as unknown as BridgeCapabilityProfile;

  it('runs a read from an offset only on a Bridge that skips rows; a plain read on any', () => {
    expect(bridgeRunsCommand(profile(true), 'read_table', { page: PAGE, table_from: 500 })).toBe(true);
    expect(bridgeRunsCommand(profile(), 'read_table', { page: PAGE, table_from: 500 })).toBe(false);
    expect(bridgeRunsCommand(profile(false), 'read_table', { page: PAGE, table_from: 500 })).toBe(false);
    expect(bridgeRunsCommand(profile(), 'read_table', { page: PAGE })).toBe(true);
  });

  it('names the offset in the batch preflight, so an older Bridge is found before the batch runs', () => {
    const offsets = (steps: unknown[]) => (browserStepCommands('core.dom.act', { steps }) ?? [])
      .filter(command => command.action === 'read_table').map(command => command.args.table_from);
    expect(offsets([{ do: 'table', from: 500 }])).toEqual([500]);
    expect(offsets([{ do: 'table' }])).toEqual([undefined]);
  });
});
