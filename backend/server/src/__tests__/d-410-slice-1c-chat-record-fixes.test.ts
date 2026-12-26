/** D-410 slice 1c — a refusal in the owner's chat shows its record under the answer (§3.4, 12; §17.1; §17.2 1).
 *
 *  Three ways a chat call reaches a declared op, each a fix of the new kind, the record: a direct call the gate
 *  refused (the model still reads the cause and fix as the call's error), a recipe run that went through with items
 *  refused (a failed run already offered every need; one that went through offered none), and a vendor-neutral call's
 *  run. Each is read back through `chatFixesFromToolResults`, the collector the orchestrator puts under the answer. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANONICAL_OP_TOOL_PREFIX, type OpTermRefusal, type RunNeed,
} from '@recued/contracts';

import { buildCanonicalOpToolDescriptors } from '../canonical-op-tool-catalog.js';
import { createChatRawOpDispatch, wrapRecipeRunResult, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { chatFixesFromToolResults } from '../install-offers/turn-offers.js';
import { dispatchRawOp } from '../raw-op-dispatch.js';
import { stampExecuteResponseAuditRun, type ExecuteResponse } from '../types.js';

// Only the direct call's dispatcher is stood in: the chat's own catch is what is under test, and the gate's throw it
// receives is the one `runRawOpThroughGateway` rethrows (`d-410-slice-1c-records-refusals.test.ts` drives the gate).
vi.mock('../raw-op-dispatch.js', async (original) => ({
  ...(await original<typeof import('../raw-op-dispatch.js')>()),
  dispatchRawOp: vi.fn(),
}));
afterEach(() => { vi.mocked(dispatchRawOp).mockReset(); });

const REFUSAL: OpTermRefusal = {
  cause: 'not_its_counterparty', term: 'take_payment',
  record: { kind: 'invoice', id: 'inv_1', read_op: 'invoice.get', in_records: { publisher: 'recued-core', pack_slug: 'd410-invoices', entity: 'invoice' } },
  words: 'The customer is not the invoice\'s.',
  fix: 'Correct the invoice\'s customer, or approve a new invoice that names them, then try again.',
};
const RECORD_NEED: RunNeed = { kind: 'record', step_id: 'charge', refusal: REFUSAL, pack_slug: 'd410-invoices', label: 'D-410 invoices' };
const SWITCH_NEED: RunNeed = { kind: 'switch', step_id: 'find', ingredient_id: 'rg-catalog', operation_id: 'search', pack_slug: 'ripgrep' };
const OWNER_CHAT = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner-1' } as never;

/** What the orchestrator puts under the answer for one call's result. */
const underTheAnswer = (result: unknown) => chatFixesFromToolResults([{ tool_name: 'tool', result }]);

describe('a direct call refused at its record', () => {
  const refusedThrow = () => Object.assign(new Error(`${REFUSAL.words} ${REFUSAL.fix}`), { code: 'REFUSED_BY_RECORD', op_term_refusal: REFUSAL });
  const call = () => createChatRawOpDispatch({ getRawOpDispatchDeps: () => ({}) } as unknown as ChatToolHandlerDeps)(
    'recued_op_recued-core.d410-invoices.charge.create', { values: { invoice_id: 'inv_1' } }, { execution_source: OWNER_CHAT } as never);

  it('tells the model its cause and fix, and puts the record under the owner\'s answer, with its pack', async () => {
    vi.mocked(dispatchRawOp).mockRejectedValueOnce(refusedThrow());
    const result = await call();
    expect(result).toEqual({
      ok: false, reason: 'execution_error', detail: `${REFUSAL.words} ${REFUSAL.fix}`,
      fixes: [{ kind: 'run_need', need: { kind: 'record', step_id: 'recued-core.d410-invoices.charge.create', refusal: REFUSAL, pack_slug: 'd410-invoices' } }],
    });
    expect(underTheAnswer(result)).toEqual([{ kind: 'run_need', need: expect.objectContaining({ kind: 'record', refusal: REFUSAL }) }]);
  });

  it('names the record\'s pack by its own slug when the op is offered under its Records row\'s generated id', async () => {
    vi.mocked(dispatchRawOp).mockRejectedValueOnce(refusedThrow());
    const result = await createChatRawOpDispatch({ getRawOpDispatchDeps: () => ({}) } as unknown as ChatToolHandlerDeps)(
      'recued_op_recued-core.records-00f3d4a317aae8ed2f2d4929cfa521fc.charge.create', {}, { execution_source: OWNER_CHAT } as never);
    expect((result as { fixes?: Array<{ need: { pack_slug?: string } }> }).fixes?.[0]?.need.pack_slug).toBe('d410-invoices');
  });

  it('any other error is the plain error it always was, with nothing under the answer', async () => {
    vi.mocked(dispatchRawOp).mockRejectedValueOnce(Object.assign(new Error('the vendor timed out'), { code: 'NETWORK_ERROR' }));
    const result = await call();
    expect(result).toEqual({ ok: false, reason: 'execution_error', detail: 'the vendor timed out' });
    // A carrier that is not a refusal's shape is not trusted as one.
    vi.mocked(dispatchRawOp).mockRejectedValueOnce(Object.assign(new Error('odd'), { op_term_refusal: { cause: 'not_its_counterparty' } }));
    expect(underTheAnswer(await call())).toEqual([]);
  });
});

describe('a recipe run in chat', () => {
  const resp = (over: Partial<ExecuteResponse>): ExecuteResponse => ({ recipe_id: 'r1', success: true, errors: [], ...over }) as ExecuteResponse;

  it('that went through with items refused offers what they needed, each record and each switch, beside what the model reads', () => {
    const result = wrapRecipeRunResult(resp({ success: true, run_needs: [RECORD_NEED, SWITCH_NEED] }));
    expect(result).toMatchObject({ ok: true, fixes: [{ kind: 'run_need', need: RECORD_NEED }, { kind: 'run_need', need: SWITCH_NEED }] });
    expect(JSON.stringify((result as { result: unknown }).result)).not.toContain('d410-invoices');
    expect(underTheAnswer(result)).toEqual([{ kind: 'run_need', need: RECORD_NEED }, { kind: 'run_need', need: SWITCH_NEED }]);
  });

  it('that went through with nothing refused reads as it always did; a failed one still offers every need', () => {
    expect(wrapRecipeRunResult(resp({ success: true }))).not.toHaveProperty('fixes');
    expect(wrapRecipeRunResult(resp({ success: false, errors: [{ code: 'REFUSED_BY_RECORD' }] as never, run_needs: [RECORD_NEED, SWITCH_NEED] })))
      .toMatchObject({ fixes: [{ kind: 'run_need', need: RECORD_NEED }, { kind: 'run_need', need: SWITCH_NEED }] });
  });
});

describe('a vendor-neutral call', () => {
  it('whose run its record refused offers the record under the answer, and its run', async () => {
    const response = { success: false, errors: [{ code: 'REFUSED_BY_RECORD' }], run_needs: [RECORD_NEED] };
    const result = await createChatRawOpDispatch({
      getCanonicalOpTools: () => buildCanonicalOpToolDescriptors({ boundConnections: [{ name: 'acme-corp', vendor: 'hubspot' }] }),
      scanInstalledPacks: undefined,
      getExecuteRecipe: () => (async () => stampExecuteResponseAuditRun(response as never, 'run-1')) as never,
    } as unknown as ChatToolHandlerDeps)(`${CANONICAL_OP_TOOL_PREFIX}contact.update`, { connection: 'acme-corp', args: { id: 'c-1' } }, {} as never);
    expect(result).toMatchObject({ ok: true, run_id: 'run-1', fixes: [{ kind: 'run_need', need: RECORD_NEED }] });
    expect(underTheAnswer(result)).toEqual([{ kind: 'run_need', need: RECORD_NEED }]);
  });
});
