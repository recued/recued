/** D-410 slice 9 — the owner's rank for an op on its pack's page, beside D-211's Risk and Approval (§3.4, 9; §17.1: "An
 *  op's rank … | the pack's page | what the owner was told | move the rank back").
 *
 *  - The select starts at Recued's proposal and offers the five ranks, named as §3.1 names them.
 *  - A rank below Recued's is written only past its warning, in the server's words, with Rank it and Cancel; after,
 *    the row keeps saying what it unlocks, as the owner was told, until they move it back.
 *  - A write replaces the owner's row, so a rank change carries the Risk, Approval and lift, and a write that asks for
 *    two yeses in turn keeps the first. */
import { describe, expect, it, vi } from 'vitest';
import type { OwnerOperationIngredientView, OwnerOperationView, PackListEntry } from '@recued/contracts';

import {
  createOwnerOperationController,
  OWNER_OPERATION_CONFIRM_ATTR,
  OWNER_OPERATION_CONFIRM_CANCEL_ATTR,
  OWNER_OPERATION_LIFT_CONFIRM_ATTR,
  OWNER_OPERATION_RANK_ATTR,
  OWNER_OPERATION_RANK_CONFIRM_ATTR,
  OWNER_OPERATION_RANK_TOLD_ATTR,
  OWNER_OPERATION_RANK_WORDS_ATTR,
  OWNER_OPERATION_RISK_ATTR,
  OWNER_OPERATION_ROW_ATTR,
  type OwnerOperationDeleteCaller,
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
const fire = (el: FakeElement, value: string): void => {
  el.value = value;
  for (const fn of el.listeners.get('change') ?? []) fn({ target: el });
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
const inventory = (withProposal = true): OwnerOperationIngredientView[] => [{
  ingredient_id: SLUG, name: 'Acme payouts', operations: [
    { operation_id: OP_ID, operation_key: 'payout.create', risk_tier: 'write', approval: 'ask',
      ...(withProposal ? { rank_proposal: { rank: 5 as const, because: 'Pay out' } } : {}),
      lift: { term: 'pay_out', record: 'bill', reads_record: false, choices: [{ level: 'known', on: 'owner_word' }] } },
  ],
}];
const WORDS = 'Recued ranks this op 5, pay or delete (Pay out). At 3, an AI automation decides it as it decides change records …';
const view = (policy: OwnerOperationView['policy'], extra: Partial<OwnerOperationView> = {}): OwnerOperationView => ({
  ingredient_id: SLUG, operation_id: OP_ID, policy, ...policy, written_at: 2, ...extra,
});

const mount = (opts: { rows?: OwnerOperationView[]; upsert?: OwnerOperationUpsertCaller; withProposal?: boolean } = {}) => {
  const upsert = vi.fn<OwnerOperationUpsertCaller>(opts.upsert ?? (async (args) => {
    const { confirm_rank_below_proposal: _r, confirm_lift: _l, confirm_risk_downgrade: _d, ...policy } = args.policy;
    return view(policy, policy.rank !== undefined && policy.rank < 5 ? { rank_words: WORDS } : {});
  }));
  const remove = vi.fn<OwnerOperationDeleteCaller>(async () => ({ deleted: true }));
  const ctrl = createOwnerOperationController({
    document: { createElement: (tag: string) => element(tag) } as unknown as Document,
    runOperations: async () => ({ ingredients: inventory(opts.withProposal ?? true) }),
    runListOverrides: async () => ({ overrides: opts.rows ?? [] }),
    runUpsertOverride: upsert,
    runDeleteOverride: remove,
    onChange: () => {},
  });
  const row = (): FakeElement => all(ctrl.renderForPack(pack) as unknown as FakeElement, OWNER_OPERATION_ROW_ATTR)[0]!;
  return { ctrl, upsert, remove, row };
};

/** A server that asks for a rank below 5 to be confirmed, as `contract-handler.ts` does. */
const askingServer: OwnerOperationUpsertCaller = async (args) => {
  if (args.policy.rank !== undefined && args.policy.rank < 5 && args.policy.confirm_rank_below_proposal !== true) {
    throw { code: 'owner_operation_rank_below_proposal_confirm', details: { proposal: 5, rank: args.policy.rank, unlocks: WORDS } };
  }
  const { confirm_rank_below_proposal: _r, ...policy } = args.policy;
  return view(policy, policy.rank !== undefined && policy.rank < 5 ? { rank_words: WORDS } : {});
};

describe('D-410 slice 9 — the owner\'s rank on its pack\'s page', () => {
  it('starts at Recued\'s proposal and offers the five ranks, named as §3.1 names them', async () => {
    const { ctrl, row } = mount();
    await ctrl.refresh();
    const select = one(row(), OWNER_OPERATION_RANK_ATTR);
    expect(select.value).toBe('');
    expect(select.children.map((option) => option.textContent)).toEqual([
      'Recued · 5 Pay, delete', 'Owner · 1 Look, draft', 'Owner · 2 Create inside Recued', 'Owner · 3 Change records',
      'Owner · 4 Send outside', 'Owner · 5 Pay, delete',
    ]);
    expect(select.getAttribute('title')).toBe('Recued ranks it 5 Pay, delete: Pay out');
    expect(all(row(), OWNER_OPERATION_RANK_TOLD_ATTR)).toEqual([]);
  });

  it('writes a rank below Recued\'s only past its warning, in the server\'s words, then keeps saying what it unlocks', async () => {
    const { ctrl, row, upsert } = mount({ upsert: vi.fn(askingServer) });
    await ctrl.refresh();
    fire(one(row(), OWNER_OPERATION_RANK_ATTR), '3');
    await flush();
    expect(upsert.mock.calls[0]![0].policy).toEqual({ rank: 3 });
    expect(one(row(), OWNER_OPERATION_RANK_WORDS_ATTR).textContent).toBe(WORDS);
    // The select keeps showing what the owner picked while it asks, not the rank still written.
    expect(one(row(), OWNER_OPERATION_RANK_ATTR).value).toBe('3');
    const confirm = one(row(), OWNER_OPERATION_RANK_CONFIRM_ATTR);
    expect(confirm.textContent).toBe('Rank it 3');
    confirm.click();
    await flush();
    expect(upsert.mock.calls[1]![0].policy).toEqual({ rank: 3, confirm_rank_below_proposal: true });
    expect(one(row(), OWNER_OPERATION_RANK_ATTR).value).toBe('3');
    expect(all(row(), OWNER_OPERATION_RANK_WORDS_ATTR)).toEqual([]);
    expect(one(row(), OWNER_OPERATION_RANK_TOLD_ATTR).textContent).toBe(WORDS);
  });

  it('Cancel writes nothing and leaves the rank as it was', async () => {
    const { ctrl, row, upsert } = mount({ upsert: vi.fn(askingServer) });
    await ctrl.refresh();
    fire(one(row(), OWNER_OPERATION_RANK_ATTR), '2');
    await flush();
    expect(one(row(), OWNER_OPERATION_RANK_ATTR).value).toBe('2');
    one(row(), OWNER_OPERATION_CONFIRM_CANCEL_ATTR).click();
    expect(all(row(), OWNER_OPERATION_RANK_WORDS_ATTR)).toEqual([]);
    expect(one(row(), OWNER_OPERATION_RANK_ATTR).value).toBe('');
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('moving it back to Recued\'s writes no rank, and deletes a row with nothing else of the owner\'s', async () => {
    const { ctrl, row, upsert, remove } = mount({ rows: [view({ rank: 3 }, { rank_words: WORDS })] });
    await ctrl.refresh();
    expect(one(row(), OWNER_OPERATION_RANK_TOLD_ATTR).textContent).toBe(WORDS);
    fire(one(row(), OWNER_OPERATION_RANK_ATTR), '');
    await flush();
    expect(upsert).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith({ ingredient_id: SLUG, operation_id: OP_ID });
    expect(all(row(), OWNER_OPERATION_RANK_TOLD_ATTR)).toEqual([]);
  });

  it('a rank change carries the Risk, Approval and lift, and a Risk change carries the rank', async () => {
    const held = view({ risk: 'admin', approval: 'always', rank: 3, lift: 'known', lift_on: 'owner_word' }, { rank_words: WORDS });
    const first = mount({ rows: [held] });
    await first.ctrl.refresh();
    fire(one(first.row(), OWNER_OPERATION_RANK_ATTR), '4');
    await flush();
    expect(first.upsert.mock.calls[0]![0].policy)
      .toEqual({ risk: 'admin', approval: 'always', lift: 'known', lift_on: 'owner_word', rank: 4 });
    const second = mount({ rows: [held] });
    await second.ctrl.refresh();
    fire(one(second.row(), OWNER_OPERATION_RISK_ATTR), 'destructive');
    await flush();
    expect(second.upsert.mock.calls[0]![0].policy)
      .toEqual({ approval: 'always', rank: 3, lift: 'known', lift_on: 'owner_word', risk: 'destructive' });
  });

  it('a write that asks for two yeses in turn keeps the first, rather than asking for it again for ever', async () => {
    // A lower risk asks first; then the lift, whose declaration changed since the owner chose it, asks too.
    const server = vi.fn<OwnerOperationUpsertCaller>(async (args) => {
      if (args.policy.risk === 'read' && args.policy.confirm_risk_downgrade !== true) {
        throw { code: 'owner_operation_risk_downgrade_confirm', details: {} };
      }
      if (args.policy.lift !== undefined && args.policy.confirm_lift !== true) {
        throw { code: 'owner_operation_lift_confirm', details: { words: 'Pay out asks you every time …' } };
      }
      return view({ risk: 'read', lift: 'known', lift_on: 'owner_word' });
    });
    const { ctrl, row } = mount({ upsert: server, rows: [view({ lift: 'known', lift_on: 'owner_word' })] });
    await ctrl.refresh();
    fire(one(row(), OWNER_OPERATION_RISK_ATTR), 'read');
    await flush();
    one(row(), OWNER_OPERATION_CONFIRM_ATTR).click();
    await flush();
    one(row(), OWNER_OPERATION_LIFT_CONFIRM_ATTR).click();
    await flush();
    expect(server).toHaveBeenCalledTimes(3);
    expect(server.mock.calls[2]![0].policy).toMatchObject({ confirm_risk_downgrade: true, confirm_lift: true });
    expect(one(row(), OWNER_OPERATION_RISK_ATTR).value).toBe('read');
  });

  it('a server older than the rank\'s control sends no proposal, and the page offers no rank', async () => {
    const { ctrl, row } = mount({ withProposal: false });
    await ctrl.refresh();
    expect(all(row(), OWNER_OPERATION_RANK_ATTR)).toEqual([]);
  });
});
