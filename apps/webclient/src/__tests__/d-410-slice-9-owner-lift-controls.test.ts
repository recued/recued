/** D-410 slice 9, part 3 — an op's lift and its checks' proof, on its pack's page, beside D-211's Risk and Approval
 *  (§3.4, 9 and 10; §17: "An op's rank, lifts, checks turned off, and proof | the pack's page").
 *
 *  - The lift is chosen from what the op can take, and written only past the strongest warning, which the page shows
 *    in the server's words before "Lift it".
 *  - A write replaces the owner's row, so changing Risk or Approval carries the rank and the lift along; before, a risk
 *    changed here erased the op's rank, and would have erased its lift.
 *  - The proof says where it stands; the test names one record and what the owner sees for it at the vendor. */
import { describe, expect, it, vi } from 'vitest';
import type { OwnerOperationIngredientView, OwnerOperationView, PackListEntry, StoredOpProof } from '@recued/contracts';

import {
  createOwnerOperationController,
  OWNER_OPERATION_ADVICE_ATTR,
  OWNER_OPERATION_APPROVAL_ATTR,
  OWNER_OPERATION_LIFT_ATTR,
  OWNER_OPERATION_LIFT_CONFIRM_ATTR,
  OWNER_OPERATION_LIFT_WORDS_ATTR,
  OWNER_OPERATION_OWNER_WORD_ATTR,
  OWNER_OPERATION_OWNER_WORD_PROVE_ATTR,
  OWNER_OPERATION_PROOF_ATTR,
  OWNER_OPERATION_PROOF_FIELD_ATTR,
  OWNER_OPERATION_PROOF_OPEN_ATTR,
  OWNER_OPERATION_PROOF_SUBMIT_ATTR,
  OWNER_OPERATION_RISK_ATTR,
  OWNER_OPERATION_ROW_ATTR,
  type OwnerOperationProveCaller,
  type OwnerOperationUpsertCaller,
} from '../settings/owner-operation-controls.js';

interface FakeElement {
  tagName: string; textContent: string; className: string; value: string; children: FakeElement[];
  attrs: Map<string, string>; listeners: Map<string, Array<(ev: unknown) => void>>;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; hasAttribute(k: string): boolean;
  appendChild(el: FakeElement): FakeElement; addEventListener(name: string, fn: (ev: unknown) => void): void; click(): void;
}
const element = (tagName: string): FakeElement => {
  const el: FakeElement = {
    tagName: tagName.toUpperCase(), textContent: '', className: '', value: '', children: [], attrs: new Map(), listeners: new Map(),
    setAttribute: (k, v) => { el.attrs.set(k, v); },
    getAttribute: (k) => el.attrs.get(k) ?? null,
    hasAttribute: (k) => el.attrs.has(k),
    appendChild: (child) => { el.children.push(child); return child; },
    addEventListener: (name, fn) => { el.listeners.set(name, [...(el.listeners.get(name) ?? []), fn]); },
    click: () => { if (!el.attrs.has('disabled')) for (const fn of el.listeners.get('click') ?? []) fn({ target: el }); },
  };
  return el;
};
const all = (root: FakeElement, attr: string): FakeElement[] =>
  [...(root.attrs.has(attr) ? [root] : []), ...root.children.flatMap((child) => all(child, attr))];
const one = (root: FakeElement, attr: string): FakeElement => {
  const found = all(root, attr)[0];
  if (found === undefined) throw new Error(`no ${attr}`);
  return found;
};
const text = (root: FakeElement): string => root.textContent + root.children.map(text).join('');
const fire = (el: FakeElement, name: 'change' | 'input', value?: string): void => {
  if (value !== undefined) el.value = value;
  for (const fn of el.listeners.get(name) ?? []) fn({ target: el });
};
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

const SLUG = 'acme-payouts';
const OP_ID = `${SLUG}.payout.create`;
const pack = {
  slug: SLUG, publisher: 'acme', name: 'Acme payouts', description: '', version: 1, pre_install: false, installed: true,
  requires: [], recipe_count: 0, recipe_refs: [],
  manifest: { manifest_version: 2, artifact_type: 'pack', slug: SLUG, publisher: 'acme', name: 'Acme payouts', description: '',
    version: 1, recipes: [], requires: [], tags: [], contents: [{ type: 'composition', composition: { schema_version: 1, slug: SLUG } }] },
} as unknown as PackListEntry;
const INVENTORY: OwnerOperationIngredientView[] = [{
  ingredient_id: SLUG, name: 'Acme payouts', operations: [
    { operation_id: OP_ID, operation_key: 'payout.create', risk_tier: 'write', approval: 'ask',
      lift: { term: 'pay_out', record: 'bill', reads_record: true, choices: [
        { level: 'known', on: 'evidence' }, { level: 'known', on: 'owner_word' },
        { level: 'vouched', on: 'evidence' }, { level: 'vouched', on: 'owner_word' },
      ] } },
    { operation_id: `${SLUG}.order.buy`, operation_key: 'order.buy', risk_tier: 'write',
      lift: { unavailable: 'Buy is lifted by setting its budget, which is not built yet.' } },
  ],
}];
const WORDS = 'Pay out asks you every time. Lifted for what is known, a payout stops asking every time …';

const mount = (opts: { rows?: OwnerOperationView[]; upsert?: OwnerOperationUpsertCaller; prove?: OwnerOperationProveCaller;
  proofs?: StoredOpProof[] } = {}) => {
  const upsert = vi.fn<OwnerOperationUpsertCaller>(opts.upsert ?? (async (args) => ({
    ingredient_id: args.ingredient_id, operation_id: args.operation_id, policy: args.policy,
    ...(args.policy.lift !== undefined ? { lift: args.policy.lift, lift_on: args.policy.lift_on } : {}),
    ...(args.policy.risk !== undefined ? { risk: args.policy.risk } : {}), written_at: 2,
  })));
  const prove = vi.fn<OwnerOperationProveCaller>(opts.prove ?? (async (args) => ({ proof: {
    ingredient_id: args.ingredient_id, operation_id: args.operation_id, terms_hash: 'h', proven: true, at: Date.UTC(2026, 11, 4),
    connection: args.connection, record_id: args.record.id, results: [] } })));
  const remove = vi.fn(async () => ({ deleted: true }));
  const ctrl = createOwnerOperationController({
    document: { createElement: (tag: string) => element(tag) } as unknown as Document,
    runOperations: async () => ({ ingredients: INVENTORY }),
    runListOverrides: async () => ({ overrides: opts.rows ?? [] }),
    runUpsertOverride: upsert,
    runDeleteOverride: remove,
    runProveTerms: prove,
    runListProofs: async () => ({ proofs: opts.proofs ?? [] }),
    onChange: () => {},
  });
  const row = (operation_id = OP_ID): FakeElement => all(ctrl.renderForPack(pack) as unknown as FakeElement, OWNER_OPERATION_ROW_ATTR)
    .find((candidate) => candidate.getAttribute('data-operation-id') === operation_id)!;
  return { ctrl, upsert, prove, row, remove };
};

describe('D-410 slice 9, part 3 — an op\'s lift on its pack\'s page', () => {
  it('offers the lifts the op can take, in the owner\'s words, starting at "Asks every time"', async () => {
    const { ctrl, row } = mount();
    await ctrl.refresh();
    const select = one(row(), OWNER_OPERATION_LIFT_ATTR);
    expect(select.value).toBe('');
    expect(select.children.map((option) => option.textContent)).toEqual([
      'Asks every time',
      'Lifted · payees you paid before, while its checks are proven',
      'Lifted · payees you paid before, on your word',
      'Lifted · new payees too, when a bill names them, while its checks are proven',
      'Lifted · new payees too, when a bill names them, on your word',
    ]);
    // One it cannot lift says why, with no choice to make.
    expect(text(row(`${SLUG}.order.buy`))).toContain('Asks every time. Buy is lifted by setting its budget, which is not built yet.');
    expect(all(row(`${SLUG}.order.buy`), OWNER_OPERATION_LIFT_ATTR)).toEqual([]);
  });

  it('writes a lift only past the strongest warning, shown in the server\'s words before "Lift it"', async () => {
    const upsert = vi.fn<OwnerOperationUpsertCaller>(async (args) => {
      if (args.policy.confirm_lift !== true) throw { code: 'owner_operation_lift_confirm', details: { words: WORDS } };
      return { ingredient_id: args.ingredient_id, operation_id: args.operation_id, policy: args.policy, lift: 'known',
        lift_on: 'owner_word', written_at: 2 };
    });
    const { ctrl, row } = mount({ upsert, rows: [{ ingredient_id: SLUG, operation_id: OP_ID, policy: { rank: 4 }, rank: 4, written_at: 1 }] });
    await ctrl.refresh();
    fire(one(row(), OWNER_OPERATION_LIFT_ATTR), 'change', 'known:owner_word');
    await flush();
    expect(upsert.mock.calls[0]![0].policy).toEqual({ rank: 4, lift: 'known', lift_on: 'owner_word' });
    expect(one(row(), OWNER_OPERATION_LIFT_WORDS_ATTR).textContent).toBe(WORDS);
    // D-410 slice 9 — the select keeps showing the lift picked while it asks.
    expect(one(row(), OWNER_OPERATION_LIFT_ATTR).value).toBe('known:owner_word');
    one(row(), OWNER_OPERATION_LIFT_CONFIRM_ATTR).click();
    await flush();
    expect(upsert.mock.calls[1]![0].policy).toEqual({ rank: 4, lift: 'known', lift_on: 'owner_word', confirm_lift: true });
    expect(one(row(), OWNER_OPERATION_LIFT_ATTR).value).toBe('known:owner_word');
    expect(all(row(), OWNER_OPERATION_LIFT_WORDS_ATTR)).toEqual([]);
  });

  it('a Risk or Approval changed here carries the op\'s rank and lift; only a row with nothing left is deleted', async () => {
    const lifted: OwnerOperationView = { ingredient_id: SLUG, operation_id: OP_ID, written_at: 1,
      policy: { approval: 'always', rank: 4, lift: 'known', lift_on: 'owner_word' }, approval: 'always', rank: 4, lift: 'known',
      lift_on: 'owner_word' };
    const { ctrl, row, upsert } = mount({ rows: [lifted] });
    await ctrl.refresh();
    fire(one(row(), OWNER_OPERATION_RISK_ATTR), 'change', 'admin');
    await flush();
    expect(upsert.mock.calls[0]![0].policy).toEqual({ approval: 'always', rank: 4, lift: 'known', lift_on: 'owner_word', risk: 'admin' });
    // Back to the Pack's approval: the rank and the lift are still the owner's, so the row is written, not deleted.
    const second = mount({ rows: [lifted] });
    await second.ctrl.refresh();
    fire(one(second.row(), OWNER_OPERATION_APPROVAL_ATTR), 'change', '');
    await flush();
    expect(second.upsert.mock.calls[0]![0].policy).toEqual({ rank: 4, lift: 'known', lift_on: 'owner_word' });
  });
});

describe('D-410 slice 9, part 3 — its checks\' proof on its pack\'s page', () => {
  it('says it is not tested, and tests it against one record with what the owner sees at the vendor', async () => {
    const { ctrl, row, prove } = mount();
    await ctrl.refresh();
    expect(text(one(row(), OWNER_OPERATION_PROOF_ATTR))).toContain('Its checks are not tested yet.');
    one(row(), OWNER_OPERATION_PROOF_OPEN_ATTR).click();
    const values: Record<string, string> = { connection: 'acme-sandbox', id: 'b7', payee: 'acct_dan', due: '40.00', currency: 'USD' };
    for (const field of all(row(), OWNER_OPERATION_PROOF_FIELD_ATTR)) fire(field, 'input', values[field.getAttribute(OWNER_OPERATION_PROOF_FIELD_ATTR)!]);
    one(row(), OWNER_OPERATION_PROOF_SUBMIT_ATTR).click();
    await flush();
    expect(prove).toHaveBeenCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, connection: 'acme-sandbox',
      record: { id: 'b7', payee: 'acct_dan', due: '40.00', currency: 'USD' } });
    expect(text(one(row(), OWNER_OPERATION_PROOF_ATTR))).toContain('Its checks were proven against bill b7 at acme-sandbox on');
    expect(all(row(), OWNER_OPERATION_PROOF_FIELD_ATTR)).toEqual([]);
  });

  it('a test with a field left empty asks for it and sends nothing', async () => {
    const { ctrl, row, prove } = mount();
    await ctrl.refresh();
    one(row(), OWNER_OPERATION_PROOF_OPEN_ATTR).click();
    one(row(), OWNER_OPERATION_PROOF_SUBMIT_ATTR).click();
    await flush();
    expect(prove).not.toHaveBeenCalled();
    expect(text(row())).toContain('Fill in each of them.');
  });

  it('a proof withdrawn, or a test that proved nothing, says why', async () => {
    const base = { ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h', at: 1, connection: 'acme', record_id: 'b7' };
    const withdrawn = mount({ proofs: [{ ...base, proven: true, results: [], withdrawn_at: 2,
      withdrawn_because: 'a payout read back different from what was checked' }] });
    await withdrawn.ctrl.refresh();
    expect(text(one(withdrawn.row(), OWNER_OPERATION_PROOF_ATTR)))
      .toContain('Its checks are not proven any more: a payout read back different from what was checked');
    const failed = mount({ proofs: [{ ...base, proven: false, results: [{ term: 'pay_out', over_due: 'let_through',
      proof: { proven: true, tried: [], cannot: [] } }] }] });
    await failed.ctrl.refresh();
    expect(text(one(failed.row(), OWNER_OPERATION_PROOF_ATTR)))
      .toContain('Its last test did not prove its checks: one cent over what is due went through.');
  });
});

describe('D-410 slice 9, piece 3 — the actions that ran on the owner\'s word, on the op\'s row', () => {
  it('says how many and when, and proves them through its checks\' test where it can; else names a check of yours', async () => {
    const LAST = Date.UTC(2026, 11, 3, 9);
    const counted = { count: 3, last_at: LAST, since: LAST - 30 * 24 * 60 * 60 * 1000 };
    const inventory: OwnerOperationIngredientView[] = [{ ...INVENTORY[0]!, operations: INVENTORY[0]!.operations.map((operation) =>
      ({ ...operation, owner_word: { ...counted, count: operation.operation_key === 'order.buy' ? 1 : 3 } })) }];
    const ctrl = createOwnerOperationController({
      document: { createElement: (tag: string) => element(tag) } as unknown as Document,
      runOperations: async () => ({ ingredients: inventory }),
      runListOverrides: async () => ({ overrides: [] }),
      runUpsertOverride: vi.fn(),
      runDeleteOverride: vi.fn(async () => ({ deleted: true })),
      runProveTerms: vi.fn(),
      runListProofs: async () => ({ proofs: [] }),
      onChange: () => {},
    });
    await ctrl.refresh();
    const rowOf = (operation_id: string): FakeElement => all(ctrl.renderForPack(pack) as unknown as FakeElement, OWNER_OPERATION_ROW_ATTR)
      .find((candidate) => candidate.getAttribute('data-operation-id') === operation_id)!;
    const payout = rowOf(OP_ID);
    expect(text(one(payout, OWNER_OPERATION_OWNER_WORD_ATTR))).toBe(`3 times in the last 30 days this ran on your word, the last on ${
      new Date(LAST).toLocaleDateString()}: no proof stood behind it. Prove it, by testing its checks, or keep it on your word.`);
    // Prove it opens its checks' test.
    expect(all(payout, OWNER_OPERATION_PROOF_FIELD_ATTR)).toEqual([]);
    one(payout, OWNER_OPERATION_OWNER_WORD_PROVE_ATTR).click();
    expect(all(rowOf(OP_ID), OWNER_OPERATION_PROOF_FIELD_ATTR).length).toBeGreaterThan(0);
    expect(all(rowOf(OP_ID), OWNER_OPERATION_OWNER_WORD_PROVE_ATTR)).toEqual([]);
    // An op whose checks cannot be tested from its record: a check of the owner's own, tested.
    const buy = rowOf(`${SLUG}.order.buy`);
    expect(text(one(buy, OWNER_OPERATION_OWNER_WORD_ATTR))).toContain('Once in the last 30 days this ran on your word');
    expect(text(one(buy, OWNER_OPERATION_OWNER_WORD_ATTR))).toContain('Prove it, with a check of yours, tested');
    expect(all(buy, OWNER_OPERATION_OWNER_WORD_PROVE_ATTR)).toEqual([]);
  });
});

describe('D-410 ruling 19 — Recued\'s AI\'s advice on each ask, switched on the op\'s row', () => {
  type Box = FakeElement & { checked?: boolean };
  const lifted: OwnerOperationView = { ingredient_id: SLUG, operation_id: OP_ID, written_at: 1,
    policy: { approval: 'always', rank: 4, lift: 'known', lift_on: 'owner_word' }, approval: 'always', rank: 4, lift: 'known',
    lift_on: 'owner_word' };
  const alone: OwnerOperationView = { ingredient_id: SLUG, operation_id: OP_ID, written_at: 1, policy: { ask_advice: true },
    ask_advice: true };

  it('off at first, its cost said; on writes the whole row with it, and anything else changed keeps it', async () => {
    const { ctrl, row, upsert } = mount({ rows: [lifted] });
    await ctrl.refresh();
    const box = one(row(), OWNER_OPERATION_ADVICE_ATTR) as Box;
    expect(box.checked).toBe(false);
    expect(text(row())).toContain('Recued\'s AI advises on each ask: one model call each time, on your free AI or your own key');
    box.checked = true;
    fire(box, 'change');
    await flush();
    expect(upsert.mock.calls[0]![0].policy).toEqual({ approval: 'always', rank: 4, lift: 'known', lift_on: 'owner_word',
      ask_advice: true });
    const other = mount({ rows: [alone] });
    await other.ctrl.refresh();
    fire(one(other.row(), OWNER_OPERATION_RISK_ATTR), 'change', 'admin');
    await flush();
    expect(other.upsert.mock.calls[0]![0].policy).toEqual({ ask_advice: true, risk: 'admin' });
    // On for an op with no row of the owner's yet: written, never taken for an empty row and deleted.
    const fresh = mount({ rows: [] });
    await fresh.ctrl.refresh();
    const first = one(fresh.row(), OWNER_OPERATION_ADVICE_ATTR) as Box;
    first.checked = true;
    fire(first, 'change');
    await flush();
    expect(fresh.upsert.mock.calls[0]![0].policy).toEqual({ ask_advice: true });
    expect(fresh.remove).not.toHaveBeenCalled();
  });

  it('off again: written without it, and a row that held nothing else is deleted', async () => {
    const kept = mount({ rows: [{ ...lifted, policy: { ...lifted.policy, ask_advice: true }, ask_advice: true }] });
    await kept.ctrl.refresh();
    const on = one(kept.row(), OWNER_OPERATION_ADVICE_ATTR) as Box;
    expect(on.checked).toBe(true);
    on.checked = false;
    fire(on, 'change');
    await flush();
    expect(kept.upsert.mock.calls[0]![0].policy).toEqual({ approval: 'always', rank: 4, lift: 'known', lift_on: 'owner_word' });
    const only = mount({ rows: [alone] });
    await only.ctrl.refresh();
    const box = one(only.row(), OWNER_OPERATION_ADVICE_ATTR) as Box;
    box.checked = false;
    fire(box, 'change');
    await flush();
    expect(only.upsert).not.toHaveBeenCalled();
    expect(only.remove).toHaveBeenCalledWith({ ingredient_id: SLUG, operation_id: OP_ID });
  });
});
