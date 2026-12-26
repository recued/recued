/** D-410 ruling 19 — the AI's advice on the owner's ask: its store, the advisor that reads a held call (the model stood
 *  in), the owner's answer kept beside it, the list that carries it to the card, and the owner's switch on the op's row.
 *  Every case that advises is paired with one that must not. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, OWNER_OPERATION_SCOPE, PII_ENTITY_MARKER_KEY, RpcError,
  type Checkpoint, type IngredientManifest, type ScanFn,
} from '@recued/contracts';
import type { PendingAsk } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';

import { withAskAdviceDecisions } from '../composition/bin/wire-notification-block.js';
import { makeContractHandlers } from '../contract-handler.js';
import { handlePendingAsks } from '../history-handler.js';
import type { MailFactAiEmail } from '../mail-facts/ai-pass.js';
import { createOwnerAskAdvisor, OWNER_ASK_ADVICE_SYSTEM_PROMPT, triggerEmailRefOf, type OwnerAskAdviceAsk } from '../owner-ask-advice.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { createOwnerAskAdviceStore, type OwnerAskAdviceStore } from '../storage/owner-ask-advice-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });
const memoryDb = (): Database.Database => { const db = new Database(':memory:'); dbs.push(db); return db; };

const SLUG = 'acme-payouts';
const OP = 'acme.payouts.refund.create';
const manifest = {
  slug: SLUG, operations: { 'refund.create': { operation_id: OP, description: 'Refund a charge: send its customer money back.' } },
} as unknown as IngredientManifest;
const ROWS = [{ label: 'Amount', value: '£150.00' }, { label: 'Customer', value: 'ana@shop.example' }];

/** A pack action held from the owner's chat: a checkpoint with no recipe. */
const rawHold = (over: Record<string, unknown> = {}): Checkpoint => ({
  checkpoint_id: 'cp_1', run_id: 'run_1',
  raw_op: { op_id: OP, catalog_slug: SLUG, operation: 'refund.create', connection_name: 'acme', op_args: { amount: 15_000 } },
  preflight_context: { held_details: ROWS },
  ...over,
} as unknown as Checkpoint);
/** The same action held in a recipe's run that an email started. */
const recipeHold = (): Checkpoint => ({
  checkpoint_id: 'cp_2', run_id: 'run_2', recipe_id: 'refund-on-request',
  approved_target: { ingredient_slug: SLUG, operation_id: 'refund.create' },
  preflight_context: { held_details: ROWS },
} as unknown as Checkpoint);
const EMAIL: MailFactAiEmail = {
  from: 'ana@shop.example', to: ['shop@acme.example'], cc: [], subject: 'Broken mug', date: '2026-12-05T09:00:00Z',
  body_text: 'My mug arrived broken. Could I have £15 back?',
};
const askFor = (checkpoint_id: string, over: Partial<OwnerAskAdviceAsk> = {}): OwnerAskAdviceAsk => ({
  ask_id: `ask_${checkpoint_id}`, handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id, run_id: 'run' }, ...over,
});

interface World {
  readonly store: OwnerAskAdviceStore;
  readonly advisor: ReturnType<typeof createOwnerAskAdvisor>;
  readonly call: ReturnType<typeof vi.fn>;
  readonly told: ReturnType<typeof vi.fn>;
  /** The model input of the n-th call, its packet parsed. */
  readonly sent: (n?: number) => { input: Record<string, unknown>; packet: { prior_tool_calls: Array<{ tool_name: string; result: Record<string, unknown> }> } };
}
const world = (setup: {
  /** The switch: on for the refund (default), off, or on for every op there is. */
  readonly on?: boolean | 'every';
  readonly checkpoints?: readonly Checkpoint[];
  readonly answer?: unknown;
  readonly fail?: Error;
  readonly paused?: boolean;
  readonly byok?: boolean;
} = {}): World => {
  const store = createOwnerAskAdviceStore(memoryDb());
  const scan = ((scope: string, segments: readonly string[]) => scope === OWNER_OPERATION_SCOPE && (setup.on ?? true)
    && (setup.on === 'every' || (segments[0] === SLUG && segments[1] === OP))
    ? [{ segments: [...segments], value: { ask_advice: true, op_hash: 'h' } }] : []) as unknown as ScanFn;
  const call = vi.fn(async () => {
    if (setup.fail !== undefined) throw setup.fail;
    return setup.answer ?? { points: ['The refund is ten times what the email asks for.'], lean: 'closer' };
  });
  const told = vi.fn();
  let clock = 1_000;
  const advisor = createOwnerAskAdvisor({
    store,
    getCheckpoint: async (id) => (setup.checkpoints ?? [rawHold(), recipeHold()]).find((c) => c.checkpoint_id === id) ?? null,
    getManifest: (slug) => (slug === SLUG ? manifest : null),
    scan: () => scan,
    runContextOf: async (run_id) => (run_id === 'run_2' ? { event: { payload: { slug: 'gmail', record_id: 'm1' } } } : undefined),
    readEmail: async (ref) => (ref.slug === 'gmail' && ref.record_id === 'm1' ? EMAIL : null),
    call,
    isPaused: () => setup.paused === true,
    byokAllowed: () => setup.byok === true,
    told,
    now: () => clock++,
  });
  return {
    store, advisor, call, told,
    sent: (n = 0) => {
      const input = (call.mock.calls[n] as unknown[])[0] as Record<string, unknown>;
      return { input, packet: JSON.parse(String(input['llm.prompt'])) };
    },
  };
};

describe('D-410 ruling 19 — the advice\'s store', () => {
  it('begins once per held call, settles only what is still being read, and keeps the first answer', () => {
    const db = memoryDb();
    const store = createOwnerAskAdviceStore(db);
    const begin = { checkpoint_id: 'cp', ask_id: 'a1', ingredient_id: SLUG, operation_id: OP, at: 1 };
    expect(store.begin(begin)).toBe(true);
    expect(store.begin({ ...begin, ask_id: 'a2' })).toBe(false);
    expect(store.get('cp')).toMatchObject({ ask_id: 'a1', view: { state: 'reading' } });
    expect(store.settle('cp', { state: 'ready', lean: 'routine', points: ['p'], read: { message: { from: 'x@y.z' } } }, 2)).toBe(true);
    expect(store.settle('cp', { state: 'unread', reason: 'late' }, 3)).toBe(false);
    expect(store.get('cp')?.view).toEqual({ state: 'ready', lean: 'routine', points: ['p'], read: { message: { from: 'x@y.z' } } });
    expect(store.decide('cp', 'declined', 4)).toBe(true);
    expect(store.decide('cp', 'approved', 5)).toBe(false);
    expect(store.get('cp')?.decision).toEqual({ answer: 'declined', at: 4 });
    expect(store.decide('nothing', 'approved', 6)).toBe(false);
    expect(store.get('nothing')).toBeNull();
    // A lean the store does not know reads as "closer", toward caution.
    db.prepare('UPDATE owner_ask_advice SET lean = ? WHERE checkpoint_id = ?').run('approve', 'cp');
    expect(store.get('cp')?.view).toMatchObject({ state: 'ready', lean: 'closer' });
  });
});

describe('D-410 ruling 19 — the advisor, on a held pack action the owner switched it on for', () => {
  it('reads its rows once its ask is raised, settles the advice, and tells the card twice: begun, then read', async () => {
    const w = world();
    await w.advisor.onAsk(askFor('cp_1'));
    expect(w.call).toHaveBeenCalledTimes(1);
    const { input, packet } = w.sent();
    expect(input['llm.system_prompt']).toBe(OWNER_ASK_ADVICE_SYSTEM_PROMPT);
    expect(input['llm.output_format']).toBe('json');
    // Background AI may not use the owner's keys here: the free models only.
    expect(input['llm.force_layer']).toBe('free');
    expect(packet.prior_tool_calls.map((c) => c.tool_name)).toEqual(['action.read']);
    expect(packet.prior_tool_calls[0]!.result).toEqual({ action: OP, what_it_does: 'Refund a charge: send its customer money back.',
      values: ROWS });
    expect(w.told.mock.calls).toEqual([['ask_cp_1'], ['ask_cp_1']]);
    expect(w.advisor.adviceOf(askFor('cp_1'))).toEqual({ state: 'ready', lean: 'closer',
      points: ['The refund is ten times what the email asks for.'], read: {} });
  });

  it('reads the email its run started from as the sender\'s, marked as mail, and names whose it was', async () => {
    const w = world({ byok: true });
    await w.advisor.onAsk(askFor('cp_2'));
    const { input, packet } = w.sent();
    expect(input['llm.force_layer']).toBe('any');
    const mail = packet.prior_tool_calls.find((c) => c.tool_name === 'core.mail.get')!;
    expect(mail.result).toMatchObject({ [PII_ENTITY_MARKER_KEY]: 'mail', from: EMAIL.from, subject: EMAIL.subject,
      body_text: EMAIL.body_text });
    expect(w.advisor.adviceOf(askFor('cp_2'))).toMatchObject({ state: 'ready', read: { message: { from: 'ana@shop.example' } } });
  });

  it('a mail fact\'s run reads the email its fact was read from, not its thing as an email', () => {
    // The thing's own slug is its fact's type: a mailbox by that name must not be read for it.
    const fact = { event: { topic: ['data', 'mail_fact', 'bill', 'thing', 'created'], payload: {
      platform: 'mail_fact', slug: 'bill', entity_type: 'thing', record_id: 'thing_1',
      record: { thing_id: 'thing_1', issuer: 'Acme Power', fact: { fact_id: 'fact_1', email: { slug: 'gmail', record_id: 'm1' } } },
    } } };
    expect(triggerEmailRefOf(fact)).toEqual({ slug: 'gmail', record_id: 'm1' });
    const noEmail = { event: { payload: { ...fact.event.payload, record: { thing_id: 'thing_1' } } } };
    expect(triggerEmailRefOf(noEmail)).toBeNull();
    // An email's own event names it itself, as before.
    expect(triggerEmailRefOf({ event: { payload: { platform: 'data', slug: 'gmail', record_id: 'm1' } } }))
      .toEqual({ slug: 'gmail', record_id: 'm1' });
    expect(triggerEmailRefOf(undefined)).toBeNull();
  });

  it('nothing for the switch off, another kind of ask, a built-in tool\'s hold, a gone checkpoint, or the ask raised again', async () => {
    const off = world({ on: false });
    await off.advisor.onAsk(askFor('cp_1'));
    expect(off.call).not.toHaveBeenCalled();
    expect(off.advisor.adviceOf(askFor('cp_1'))).toBeNull();
    // On for every op there is: a built-in tool's hold has no row of its own, so still none.
    const w = world({ on: 'every', checkpoints: [rawHold(), rawHold({ checkpoint_id: 'cp_t', raw_op: { op_id: 'case.reply', catalog_slug: 'case.reply',
      operation: 'case.reply', connection_name: '', op_args: {}, tier1_tool: 'case.reply' } })] });
    await w.advisor.onAsk(askFor('cp_1', { handler_kind: 'gateway.preflight.gathered' }));
    await w.advisor.onAsk(askFor('cp_t'));
    await w.advisor.onAsk(askFor('cp_gone'));
    expect(w.call).not.toHaveBeenCalled();
    await w.advisor.onAsk(askFor('cp_1'));
    await w.advisor.onAsk(askFor('cp_1', { ask_id: 'ask_again' }));
    expect(w.call).toHaveBeenCalledTimes(1);
    expect(w.told).not.toHaveBeenCalledWith('ask_again');
  });

  it('says why there is none: AI paused, no model, no answer it can read; a missing lean is "closer"', async () => {
    const paused = world({ paused: true });
    await paused.advisor.onAsk(askFor('cp_1'));
    expect(paused.call).not.toHaveBeenCalled();
    expect(paused.advisor.adviceOf(askFor('cp_1'))).toEqual({ state: 'unread', reason: 'AI is paused' });
    const noModel = world({ fail: Object.assign(new Error('no model is configured'), { code: 'AI_LLM_UNAVAILABLE' }) });
    await noModel.advisor.onAsk(askFor('cp_1'));
    expect(noModel.advisor.adviceOf(askFor('cp_1'))).toEqual({ state: 'unread', reason: 'no AI model answered (Settings → AI)' });
    const down = world({ fail: new Error('socket hang up') });
    await down.advisor.onAsk(askFor('cp_1'));
    expect(down.advisor.adviceOf(askFor('cp_1'))).toEqual({ state: 'unread', reason: 'the AI could not be reached' });
    const garbled = world({ answer: 'I think it is fine' });
    await garbled.advisor.onAsk(askFor('cp_1'));
    expect(garbled.advisor.adviceOf(askFor('cp_1'))).toEqual({ state: 'unread', reason: 'its answer could not be read' });
    const noLean = world({ answer: { points: ['Looks like the usual refund.'] } });
    await noLean.advisor.onAsk(askFor('cp_1'));
    expect(noLean.advisor.adviceOf(askFor('cp_1'))).toMatchObject({ state: 'ready', lean: 'closer' });
  });
});

describe('D-410 ruling 19 — the owner\'s answer, kept beside the advice', () => {
  it('approved when the run goes on and declined when it is denied, kept before the run moves; none without a getter', async () => {
    const w = world();
    await w.advisor.onAsk(askFor('cp_1'));
    await w.advisor.onAsk(askFor('cp_2'));
    const order: string[] = [];
    const inner = {
      resumeRun: vi.fn(async () => { order.push(`resume:${w.store.get('cp_1')?.decision?.answer}`); }),
      denyRun: vi.fn(async () => { order.push(`deny:${w.store.get('cp_2')?.decision?.answer}`); }),
    };
    const wrapped = withAskAdviceDecisions(inner, () => w.advisor);
    await wrapped.resumeRun(rawHold(), {} as never);
    await wrapped.denyRun(recipeHold(), {} as never);
    expect(order).toEqual(['resume:approved', 'deny:declined']);
    expect(withAskAdviceDecisions(inner, undefined)).toBe(inner);
  });
});

describe('D-410 ruling 19 — the list carries it to the card', () => {
  const pending = (ask_id: string): PendingAsk => ({
    ask_id, status: 'open', created_at: 1, message: { text: 'Approve?' }, options: [{ id: 'approve', label: 'Approve' }],
    handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id: ask_id === 'a1' ? 'cp_1' : 'cp_x' },
  } as unknown as PendingAsk);

  it('on the ask that has advice, on no other; a resolver that throws costs only its own ask', async () => {
    const w = world();
    await w.advisor.onAsk(askFor('cp_1'));
    const listed = await handlePendingAsks({ listOpenAsks: async () => [pending('a1'), pending('a2')],
      askAdviceOf: (ask: PendingAsk) => w.advisor.adviceOf(ask) } as never);
    expect(listed.asks.find((a) => a.ask_id === 'a1')?.advice).toMatchObject({ state: 'ready', lean: 'closer' });
    expect(listed.asks.find((a) => a.ask_id === 'a2')).not.toHaveProperty('advice');
    const broken = await handlePendingAsks({ listOpenAsks: async () => [pending('a1')],
      askAdviceOf: () => { throw new Error('store locked'); } } as never);
    expect(broken.asks).toHaveLength(1);
    expect(broken.asks[0]).not.toHaveProperty('advice');
  });
});

describe('D-410 ruling 19 — the owner\'s switch, on the op\'s row', () => {
  const contracts = () => {
    const db = memoryDb();
    const store: ContractStore = createContractStore(db, { now: () => 1_764_000_000_000 });
    store.seedSchema(D165_CONTRACT_SCHEMA);
    const pack = { slug: SLUG, name: 'Acme payouts', description: 'fixture', author: 'acme', kind: 'connection', category: 'action',
      risk_tier: 'read', input: {}, output: {},
      operations: { 'refund.create': { operation_id: OP, risk_tier: 'write' } },
      surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' },
        executes: { 'refund.create': { kind: 'rest', method: 'POST', path_template: '/r' } } } },
    } as unknown as IngredientManifest;
    const slice = makeContractHandlers({ store, getManifest: (slug) => (slug === SLUG ? pack : null), listManifests: () => [pack],
      auditLog: { logActivity: async () => undefined } as unknown as AuditLogStore })!;
    const upsert = (policy: Record<string, unknown>) => slice.handlers['collection.operation.upsertOwnerOverride'](
      { ingredient_id: SLUG, operation_id: OP, policy } as never, undefined as never) as unknown as Promise<Record<string, unknown>>;
    return { store, upsert };
  };
  const refusal = async (write: Promise<unknown>): Promise<string> => {
    try { await write; } catch (error) { return (error as RpcError).message; }
    throw new Error('expected a refusal');
  };

  it('kept as true beside the rest of the row, carried in its view and its policy; off is its absence', async () => {
    const { store, upsert } = contracts();
    const view = await upsert({ approval: 'always', ask_advice: true });
    expect(view).toMatchObject({ approval: 'always', ask_advice: true, policy: { approval: 'always', ask_advice: true } });
    expect(store.get(OWNER_OPERATION_SCOPE, [SLUG, OP])?.value).toMatchObject({ ask_advice: true });
    const off = await upsert({ approval: 'always', ask_advice: false });
    expect(off).not.toHaveProperty('ask_advice');
    expect(store.get(OWNER_OPERATION_SCOPE, [SLUG, OP])?.value).not.toHaveProperty('ask_advice');
    // Alone, it is a row of the owner's.
    expect(await upsert({ ask_advice: true })).toMatchObject({ ask_advice: true });
  });

  it('refuses anything but true or false, and a row left with nothing of the owner\'s', async () => {
    const { upsert } = contracts();
    expect(await refusal(upsert({ ask_advice: 'yes' }))).toContain('policy.ask_advice must be true or false');
    expect(await refusal(upsert({ ask_advice: false }))).toContain('policy must set risk, approval, rank, lift and/or ask_advice');
  });
});
