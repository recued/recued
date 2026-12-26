/** D-410 ruling 16, part 4 — the owner's own checks on an op's row on its pack's page (§3.8; §17: "checks turned off").
 *
 *  - An op that declares a term and writes has a Checks block: Recued's checks it makes, each Recued's, turned off or
 *    with one of the owner's in its place; the owner's checks, each saying where it stands.
 *  - Adding one sends exactly what the owner said; one that stands in for Recued's, or turns Recued's off, is written
 *    only past the server's words.
 *  - The test asks for the call's fields the check reads and what the evidence approves, and says what Recued found.
 *  The server here remembers what it was told, so each step is read back as the next render shows it. */
import { describe, expect, it, vi } from 'vitest';
import type {
  OwnerCheckInput, OwnerCheckRecipeOption, OwnerOperationIngredientView, PackListEntry, StoredOwnerCheckTest,
} from '@recued/contracts';

import {
  OWNER_CHECK_ADD_ATTR, OWNER_CHECK_AI_SELECTED_ATTR, OWNER_CHECK_ASKS_AI_ATTR, OWNER_CHECK_ATTR, OWNER_CHECK_CANCEL_ATTR, OWNER_CHECK_CONFIRM_ATTR, OWNER_CHECK_ERROR_ATTR,
  OWNER_CHECK_FIELD_ATTR, OWNER_CHECK_FORM_ATTR,
  OWNER_CHECK_RECUED_ATTR, OWNER_CHECK_REMOVE_ATTR, OWNER_CHECK_ROW_ADD_ATTR, OWNER_CHECK_STANDING_ATTR,
  OWNER_CHECK_SUBMIT_ATTR, OWNER_CHECK_TEST_ASK_ATTR, OWNER_CHECK_PRACTICE_NOTE_ATTR, OWNER_CHECK_TEST_OPEN_ATTR, OWNER_CHECK_TEST_RESULT_ATTR,
  OWNER_CHECK_TEST_SUBMIT_ATTR,
  OWNER_CHECK_TURN_OFF_ATTR, OWNER_CHECK_UNREADABLE_ATTR, OWNER_CHECK_WORDS_ATTR, OWNER_CHECKS_ATTR, OWNER_CHECKS_TOGGLE_ATTR,
  callPathsOf, type OwnerCheckRow, type OwnerChecksRpc,
} from '../settings/owner-check-controls.js';
import { createOwnerOperationController, OWNER_OPERATION_ROW_ATTR } from '../settings/owner-operation-controls.js';

interface FakeElement {
  tagName: string; textContent: string; className: string; value: string; checked?: boolean; children: FakeElement[];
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
const find = (root: FakeElement, attr: string, value?: string): FakeElement | undefined =>
  all(root, attr).find((el) => value === undefined || el.getAttribute(attr) === value);
const one = (root: FakeElement, attr: string, value?: string): FakeElement => {
  const found = find(root, attr, value);
  if (found === undefined) throw new Error(`no ${attr}${value === undefined ? '' : `=${value}`}`);
  return found;
};
const text = (root: FakeElement): string => root.textContent + root.children.map(text).join('');
const fire = (el: FakeElement, name: 'change' | 'input', value?: string): void => {
  if (value !== undefined) el.value = value;
  for (const fn of el.listeners.get(name) ?? []) fn({ target: el });
};
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

const SLUG = 'acme-payouts';
const OP_ID = `${SLUG}.payout.create`;
const ERP = 'acme-erp';
const pack = {
  slug: SLUG, publisher: 'acme', name: 'Acme payouts', description: '', version: 1, pre_install: false, installed: true,
  requires: [], recipe_count: 0, recipe_refs: [],
  manifest: { manifest_version: 2, artifact_type: 'pack', slug: SLUG, publisher: 'acme', name: 'Acme payouts', description: '',
    version: 1, recipes: [], requires: [], tags: [], contents: [{ type: 'composition', composition: { schema_version: 1, slug: SLUG } }] },
} as unknown as PackListEntry;
const INVENTORY: OwnerOperationIngredientView[] = [
  { ingredient_id: SLUG, name: 'Acme payouts', operations: [
    { operation_id: OP_ID, operation_key: 'payout.create', risk_tier: 'write', approval: 'ask',
      recued_checks: ['payee', 'amount', 'twice'] },
    { operation_id: `${SLUG}.transfer.create`, operation_key: 'transfer.create', risk_tier: 'write', recued_checks: [] },
    { operation_id: `${SLUG}.payout.get`, operation_key: 'payout.get', risk_tier: 'read' },
  ] },
  // Another pack's: its read is evidence a check may take, and its ops are not on this pack's page.
  { ingredient_id: ERP, name: 'Acme ERP', pack_slug: ERP, operations: [
    { operation_id: `${ERP}.approval.get`, operation_key: 'approval.get', risk_tier: 'read' },
  ] },
];
const WARNING = 'It takes the place of Recued\'s checks of the payee and the amount. A wrong one would let a payout through.';
const NOW = Date.UTC(2026, 11, 4, 12);

/** A server that remembers: what is written is listed, what is removed is gone, a test is kept on its check. */
const fakeServer = (seed: { checks?: OwnerCheckRow[]; unreadable?: string[]; proven?: boolean; refuse?: unknown;
  recipes?: OwnerCheckRecipeOption[]; recipesFail?: unknown } = {}) => {
  const state = { checks: [...(seed.checks ?? [])], unreadable: [...(seed.unreadable ?? [])] };
  const rpc = {
    list: vi.fn<OwnerChecksRpc['list']>(async ({ ingredient_id }) => ({
      checks: state.checks.filter((check) => check.ingredient_id === ingredient_id),
      unreadable: state.unreadable.filter((entry) => entry.startsWith(`${ingredient_id}.`)),
    })),
    write: vi.fn<OwnerChecksRpc['write']>(async (args) => {
      if (seed.refuse !== undefined) throw seed.refuse;
      if ((args.check.replaces ?? []).length > 0 && args.confirm !== true) throw { code: 'owner_check_confirm', details: { words: WARNING } };
      const check: OwnerCheckRow = { ...args.check, ingredient_id: args.ingredient_id, operation_id: args.operation_id, terms_hash: 'h' };
      state.checks = [...state.checks.filter((row) => row.check_id !== check.check_id), check];
      return { check };
    }),
    remove: vi.fn<OwnerChecksRpc['remove']>(async (args) => {
      state.checks = state.checks.filter((row) => row.check_id !== args.check_id);
      state.unreadable = state.unreadable.filter((entry) => !entry.endsWith(`/${args.check_id}`));
      return { deleted: true };
    }),
    recipes: vi.fn<OwnerChecksRpc['recipes']>(async () => {
      if (seed.recipesFail !== undefined) throw seed.recipesFail;
      return { recipes: seed.recipes ?? [] };
    }),
    test: vi.fn<OwnerChecksRpc['test']>(async (args) => {
      const proven = seed.proven ?? true;
      const test: StoredOwnerCheckTest = { ingredient_id: args.ingredient_id, operation_id: args.operation_id,
        check_id: args.check_id, definition_hash: 'd', proven, at: NOW,
        result: proven
          ? { proven, cannot: [], tried: [{ match: 0, kind: 'other_value', refused: true }, { match: 1, kind: 'over_approved', refused: true }] }
          : { proven, cannot: [], tried: [], example_refused: '"Finance approval" does not vouch for this call: its "payee" is not the call\'s "body.payee".' } };
      state.checks = state.checks.map((row) => (row.check_id !== args.check_id ? row
        : { ...row, test, ...(proven ? { tested: true as const } : {}) }));
      return { test };
    }),
  };
  return { state, rpc };
};

const mount = (server: ReturnType<typeof fakeServer>,
  opts: { readonly readOnly?: boolean; readonly inventory?: OwnerOperationIngredientView[] } = {}) => {
  const ctrl = createOwnerOperationController({
    document: { createElement: (tag: string) => element(tag) } as unknown as Document,
    runOperations: async () => ({ ingredients: opts.inventory ?? INVENTORY }),
    runListOverrides: async () => ({ overrides: [] }),
    ...(opts.readOnly === true ? {} : {
      runUpsertOverride: vi.fn(async () => { throw new Error('not here'); }),
      runDeleteOverride: vi.fn(async () => ({ deleted: true })),
    }),
    runOwnerChecks: server.rpc,
    onChange: () => {},
  });
  const row = (operation_id = OP_ID): FakeElement => all(ctrl.renderForPack(pack) as unknown as FakeElement, OWNER_OPERATION_ROW_ATTR)
    .find((candidate) => candidate.getAttribute('data-operation-id') === operation_id)!;
  const field = (name: string, root = row()): FakeElement => one(root, OWNER_CHECK_FIELD_ATTR, name);
  const openChecks = (operation_id = OP_ID): FakeElement => { one(row(operation_id), OWNER_CHECKS_TOGGLE_ATTR).click(); return row(operation_id); };
  return { ctrl, row, field, openChecks };
};

const FINANCE: OwnerCheckRow = {
  check_id: 'finance-approval', name: 'Finance approval', ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h',
  replaces: ['payee', 'amount'],
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'body.bill_id' }, connection: 'erp',
    record_at: 'result' },
  matches: [
    { kind: 'same', call: 'body.payee', source: 'payee' },
    { kind: 'at_most', call: 'body.amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
  ],
  evidence_id: 'id',
};

describe('D-410 ruling 16, part 4 — the Checks block on an op\'s row', () => {
  it('is closed until opened, then lists Recued\'s checks the op makes; an op that takes none has no block', async () => {
    const server = fakeServer();
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    expect(server.rpc.list).toHaveBeenCalledTimes(1);
    expect(server.rpc.list).toHaveBeenCalledWith({ ingredient_id: SLUG });
    expect(text(one(row(), OWNER_CHECKS_TOGGLE_ATTR))).toBe('▸ Checks: Recued\'s 3, yours 0');
    expect(all(row(), OWNER_CHECK_RECUED_ATTR)).toEqual([]);
    const opened = openChecks();
    expect(all(opened, OWNER_CHECK_RECUED_ATTR).map((item) => text(item))).toEqual([
      'The payee is the record\'s ownRecued checks itTurn off',
      'The amount is within what is dueRecued checks itTurn off',
      'Never twice for one recordRecued checks itTurn off',
    ]);
    expect(find(opened, OWNER_CHECK_ADD_ATTR)).toBeDefined();
    // One that makes none: the owner's checks add to none.
    expect(text(openChecks(`${SLUG}.transfer.create`))).toContain('Recued makes no check of its own on this operation');
    expect(find(row(`${SLUG}.payout.get`), OWNER_CHECKS_ATTR)).toBeUndefined();
  });

  it('says where each of the owner\'s checks stands, and which of Recued\'s each stands in for', async () => {
    const test = (over: Partial<StoredOwnerCheckTest>): StoredOwnerCheckTest => ({ ingredient_id: SLUG, operation_id: OP_ID,
      check_id: 'x', definition_hash: 'd', proven: true, at: NOW, result: { proven: true, tried: [], cannot: [] }, ...over });
    const server = fakeServer({ checks: [
      { ...FINANCE, test: test({}), tested: true },
      { ...FINANCE, check_id: 'cfo', name: 'CFO', replaces: [], test: test({ withdrawn_at: NOW,
        withdrawn_because: 'a payout read back different from what was checked' }) },
      { ...FINANCE, check_id: 'failed', name: 'Failed', replaces: [], test: test({ proven: false,
        result: { proven: false, cannot: [], tried: [{ match: 1, kind: 'over_approved', refused: false }] } }) },
      { ...FINANCE, check_id: 'new', name: 'New', replaces: [] },
      { ...FINANCE, check_id: 'old', name: 'Old', replaces: ['twice'], stale: true },
      { check_id: 'off-twice', name: 'Turned off: never twice', ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h', replaces: ['twice'] },
    ] });
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    expect(text(one(row(), OWNER_CHECKS_TOGGLE_ATTR))).toBe('▸ Checks: Recued\'s 3, yours 6 (1 vouches)');
    const opened = openChecks();
    const standing = (check_id: string): string => text(one(one(opened, OWNER_CHECK_ATTR, check_id), OWNER_CHECK_STANDING_ATTR));
    expect(standing('finance-approval')).toBe(`Vouches: its test passed on ${new Date(NOW).toLocaleDateString()}.`);
    expect(standing('cfo')).toBe('Not vouching: a payout read back different from what was checked. Test it again.');
    expect(standing('failed')).toBe('Not vouching: its last test failed. A wrong call went through: more than was approved.');
    expect(standing('new')).toBe('Not tested yet: it refuses what fails it, and what it lets through goes ahead on your word.');
    expect(standing('old')).toBe('Its pack changed this action: what it stands in for is Recued\'s again until you write it anew.');
    expect(standing('off-twice')).toBe('Turned off: a call it would have refused goes ahead, on your word.');
    expect(text(one(opened, OWNER_CHECK_ATTR, 'finance-approval'))).toContain(
      'Reads acme-erp\'s approval.get on erp: the call\'s body.payee is the same as its payee; the call\'s body.amount is at most its approved.');
    // Recued's, as the gate takes them: in the owner's hands, turned off (the stale one sets nothing aside).
    expect(all(opened, OWNER_CHECK_RECUED_ATTR).map((item) => text(item))).toEqual([
      'The payee is the record\'s ownyour "Finance approval" in its place',
      'The amount is within what is dueyour "Finance approval" in its place',
      'Never twice for one recordturned off',
    ]);
    // A check that reads nothing, or one its pack set aside, has nothing to test.
    expect(find(one(opened, OWNER_CHECK_ATTR, 'off-twice'), OWNER_CHECK_TEST_OPEN_ATTR)).toBeUndefined();
    expect(find(one(opened, OWNER_CHECK_ATTR, 'old'), OWNER_CHECK_TEST_OPEN_ATTR)).toBeUndefined();
    expect(text(one(one(opened, OWNER_CHECK_ATTR, 'finance-approval'), OWNER_CHECK_TEST_OPEN_ATTR))).toBe('Test again');
  });

  it('turns one of Recued\'s off only past the server\'s words', async () => {
    const server = fakeServer();
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_TURN_OFF_ATTR, 'twice').click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID,
      check: { check_id: 'off-twice', name: 'Turned off: never twice for one record', replaces: ['twice'] } });
    // It asks under the check being turned off, in place of its Turn off: one Write it on the page.
    const twice = one(row(), OWNER_CHECK_RECUED_ATTR, 'twice');
    expect(text(one(twice, OWNER_CHECK_WORDS_ATTR))).toBe(WARNING);
    expect(find(twice, OWNER_CHECK_TURN_OFF_ATTR)).toBeUndefined();
    expect(all(row(), OWNER_CHECK_CONFIRM_ATTR)).toHaveLength(1);
    expect(all(row(), OWNER_CHECK_WORDS_ATTR)).toHaveLength(1);
    expect(server.state.checks).toEqual([]);
    one(row(), OWNER_CHECK_CONFIRM_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, confirm: true,
      check: { check_id: 'off-twice', name: 'Turned off: never twice for one record', replaces: ['twice'] } });
    expect(find(row(), OWNER_CHECK_WORDS_ATTR)).toBeUndefined();
    expect(text(one(row(), OWNER_CHECK_RECUED_ATTR, 'twice'))).toBe('Never twice for one recordturned off');
    expect(find(one(row(), OWNER_CHECK_RECUED_ATTR, 'twice'), OWNER_CHECK_TURN_OFF_ATTR)).toBeUndefined();
  });

  it('adds a check that reads another pack\'s record, sending exactly what the owner said', async () => {
    const server = fakeServer();
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'Finance approval');
    // The reads a check may take its evidence from are every installed pack's, this one's and others'.
    expect(field('read').children.map((option) => option.textContent)).toEqual(
      ['Choose a read…', 'Acme payouts: payout.get', 'Acme ERP: approval.get']);
    fire(field('read'), 'change', `${ERP}\u0000approval.get`);
    fire(field('connection'), 'input', 'erp');
    fire(field('arg.0.read'), 'input', 'reference');
    fire(field('arg.0.call'), 'input', 'body.bill_id');
    fire(field('record_at'), 'input', 'result');
    fire(field('evidence_id'), 'input', 'id');
    fire(field('match.0.call'), 'input', 'body.payee');
    fire(field('match.0.source'), 'input', 'payee');
    one(row(), OWNER_CHECK_ROW_ADD_ATTR, 'match').click();
    fire(field('match.1.kind'), 'change', 'at_most');
    fire(field('match.1.call'), 'input', 'body.amount');
    fire(field('match.1.source'), 'input', 'approved');
    fire(field('match.1.currency'), 'input', 'usd');
    for (const family of ['payee', 'amount']) {
      const box = field(`replaces.${family}`);
      box.checked = true;
      fire(box, 'change');
    }
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    const said: OwnerCheckInput = {
      check_id: 'finance-approval', name: 'Finance approval', replaces: ['payee', 'amount'],
      matches: [
        { kind: 'same', call: 'body.payee', source: 'payee' },
        { kind: 'at_most', call: 'body.amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
      ],
      source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'body.bill_id' }, connection: 'erp',
        record_at: 'result' },
      evidence_id: 'id',
    };
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: said });
    // It stands in for two of Recued's, so the form waits for the owner's yes, in the server's words, where they
    // pressed Write it: in place of the form's own buttons.
    const asking = one(row(), OWNER_CHECK_FORM_ATTR, 'add');
    expect(text(one(asking, OWNER_CHECK_WORDS_ATTR))).toBe(WARNING);
    expect(find(asking, OWNER_CHECK_SUBMIT_ATTR)).toBeUndefined();
    expect(all(row(), OWNER_CHECK_CONFIRM_ATTR)).toHaveLength(1);
    // Cancel withdraws the warning and keeps what the owner wrote; Write it asks again.
    one(asking, OWNER_CHECK_CANCEL_ATTR, 'confirm').click();
    expect(find(row(), OWNER_CHECK_WORDS_ATTR)).toBeUndefined();
    expect(field('name').value).toBe('Finance approval');
    expect(field('match.1.currency').value).toBe('usd');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenCalledTimes(2);
    expect(server.state.checks).toEqual([]);
    one(row(), OWNER_CHECK_CONFIRM_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: said, confirm: true });
    expect(find(row(), OWNER_CHECK_SUBMIT_ATTR)).toBeUndefined();
    expect(text(one(one(row(), OWNER_CHECK_ATTR, 'finance-approval'), OWNER_CHECK_STANDING_ATTR)))
      .toBe('Not tested yet: it refuses what fails it, and what it lets through goes ahead on your word.');
    expect(text(one(row(), OWNER_CHECK_RECUED_ATTR, 'payee'))).toBe('The payee is the record\'s ownyour "Finance approval" in its place');
  });

  it('adds a check on an emailed approval, from the people the owner names, without asking: it only adds', async () => {
    const server = fakeServer({ checks: [{ ...FINANCE, check_id: 'emailed-approval', name: 'Older', replaces: [] }] });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'Emailed approval');
    fire(field('kind'), 'change', 'mail_fact');
    fire(field('type'), 'input', 'bill');
    fire(field('from'), 'input', 'super@ownercompany.example, cfo@ownercompany.example');
    fire(field('identity.0.variable'), 'input', 'invoice_number');
    fire(field('identity.0.call'), 'input', 'body.bill_id');
    one(row(), OWNER_CHECK_ROW_ADD_ATTR, 'identity').click();
    fire(field('identity.1.variable'), 'input', 'issuer');
    fire(field('identity.1.value'), 'input', 'Acme Supplies');
    fire(field('match.0.kind'), 'change', 'at_most');
    fire(field('match.0.call'), 'input', 'body.amount');
    fire(field('match.0.source'), 'input', 'amount_due.amount');
    fire(field('match.0.currency_from'), 'change', 'source');
    fire(field('match.0.currency'), 'input', 'amount_due.currency');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    // Its id is its name's, apart from the op's other check of that name.
    expect(server.rpc.write).toHaveBeenCalledTimes(1);
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: {
      check_id: 'emailed-approval-2', name: 'Emailed approval',
      matches: [{ kind: 'at_most', call: 'body.amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
        currency: { source: 'amount_due.currency' } }],
      source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example', 'cfo@ownercompany.example'],
        identity: { invoice_number: 'body.bill_id', issuer: { value: 'Acme Supplies' } } },
    } });
    expect(text(one(row(), OWNER_CHECK_ATTR, 'emailed-approval-2'))).toContain(
      'Reads an email\'s bill from super@ownercompany.example, cfo@ownercompany.example');
  });

  it('tests a check on the call\'s fields it reads and what the evidence approves, and says what Recued found', async () => {
    const server = fakeServer({ checks: [FINANCE, { ...FINANCE, check_id: 'own-pack', name: 'Own pack',
      source: { kind: 'op', ingredient_id: SLUG, operation: 'payout.get', args: { id: 'body.bill_id' } } }] });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    expect(text(one(row(), OWNER_CHECKS_TOGGLE_ATTR))).toBe('▸ Checks: Recued\'s 3, yours 2 (none vouches yet)');
    one(one(openChecks(), OWNER_CHECK_ATTR, 'finance-approval'), OWNER_CHECK_TEST_OPEN_ATTR).click();
    const form = one(row(), OWNER_CHECK_ATTR, 'finance-approval');
    expect(all(form, OWNER_CHECK_FIELD_ATTR).map((input) => input.getAttribute(OWNER_CHECK_FIELD_ATTR))).toEqual([
      'test.call.body.bill_id', 'test.call.body.payee', 'test.call.body.amount', 'test.approved.approved']);
    expect(callPathsOf(FINANCE)).toEqual(['body.bill_id', 'body.payee', 'body.amount']);
    fire(field('test.call.body.bill_id'), 'input', 'b1');
    fire(field('test.call.body.payee'), 'input', 'acct_ana');
    fire(field('test.call.body.amount'), 'input', ' 12500 ');
    fire(field('test.approved.approved'), 'input', '125.00');
    one(row(), OWNER_CHECK_TEST_SUBMIT_ATTR, 'finance-approval').click();
    await flush();
    expect(server.rpc.test).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check_id: 'finance-approval',
      example: { args: { 'body.bill_id': 'b1', 'body.payee': 'acct_ana', 'body.amount': '12500' }, approved: { approved: '125.00' } } });
    const tested = one(row(), OWNER_CHECK_ATTR, 'finance-approval');
    expect(text(one(tested, OWNER_CHECK_TEST_RESULT_ATTR))).toBe('Its test passed: your example was vouched for, and 2 wrong calls were refused.');
    expect(one(tested, OWNER_CHECK_STANDING_ATTR).getAttribute(OWNER_CHECK_STANDING_ATTR)).toBe('vouches');
    expect(text(one(row(), OWNER_CHECKS_TOGGLE_ATTR))).toBe('▾ Checks: Recued\'s 3, yours 2 (1 vouches)');
    // A read of the call's own pack names no connection: the test asks for the one to read it on.
    one(one(row(), OWNER_CHECK_ATTR, 'own-pack'), OWNER_CHECK_TEST_OPEN_ATTR).click();
    fire(field('test.call.body.bill_id'), 'input', 'b1');
    fire(field('test.connection'), 'input', 'acme-live');
    one(row(), OWNER_CHECK_TEST_SUBMIT_ATTR, 'own-pack').click();
    await flush();
    expect(server.rpc.test).toHaveBeenLastCalledWith(expect.objectContaining({ check_id: 'own-pack', connection: 'acme-live' }));
  });

  it('a check on a recipe of the owner\'s says what it runs, and its test asks for the call\'s values its settings take', async () => {
    const budget: OwnerCheckRow = {
      check_id: 'budget', name: 'The month\'s budget', ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h',
      source: { kind: 'recipe', recipe_id: 'budget-left', config: { team: 'body.team', month: { value: '2026-12' } },
        section: 'Budget', recipe_hash: 'a'.repeat(64) },
      matches: [{ kind: 'at_most', call: 'body.amount', source: 'left', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } }],
      each_read: true,
    };
    const server = fakeServer({ checks: [budget] });
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    const item = one(openChecks(), OWNER_CHECK_ATTR, 'budget');
    expect(text(item)).toContain('Reads the recipe budget-left\'s "Budget": the call\'s body.amount is at most its left.');
    one(item, OWNER_CHECK_TEST_OPEN_ATTR).click();
    expect(all(one(row(), OWNER_CHECK_ATTR, 'budget'), OWNER_CHECK_FIELD_ATTR).map((input) => input.getAttribute(OWNER_CHECK_FIELD_ATTR)))
      .toEqual(['test.call.body.team', 'test.call.body.amount', 'test.approved.left']);
    expect(callPathsOf(budget)).toEqual(['body.team', 'body.amount']);
  });

  it('a failed test says why, and the check does not vouch', async () => {
    const server = fakeServer({ checks: [FINANCE], proven: false });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(one(openChecks(), OWNER_CHECK_ATTR, 'finance-approval'), OWNER_CHECK_TEST_OPEN_ATTR).click();
    fire(field('test.call.body.payee'), 'input', 'acct_bob');
    one(row(), OWNER_CHECK_TEST_SUBMIT_ATTR, 'finance-approval').click();
    await flush();
    const failed = one(row(), OWNER_CHECK_ATTR, 'finance-approval');
    expect(text(one(failed, OWNER_CHECK_TEST_RESULT_ATTR))).toBe('Its test failed. Your example was refused: "Finance approval" '
      + 'does not vouch for this call: its "payee" is not the call\'s "body.payee".');
    expect(one(failed, OWNER_CHECK_STANDING_ATTR).getAttribute(OWNER_CHECK_STANDING_ATTR)).toBe('word');
  });

  it('a refusal shows the server\'s words, and keeps what the owner wrote', async () => {
    const server = fakeServer({ refuse: { code: 'owner_check_invalid', message: 'It compares nothing.' } });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'Nothing');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(find(row(), OWNER_CHECK_ERROR_ATTR)).toBeDefined();
    expect(field('name').value).toBe('Nothing');
  });

  it('a check that cannot be read is said on its own op, with its Remove, though the op\'s id holds a slash', async () => {
    // The server names it `<operation_id>/<check_id>`, and an ingredient's id may hold a slash; a check's never does.
    const ingredient_id = 'acme/payouts-extra';
    const operation_id = `${ingredient_id}.refund.create`;
    const inventory: OwnerOperationIngredientView[] = [{ ingredient_id, name: 'Acme payouts extra', pack_slug: SLUG,
      operations: [{ operation_id, operation_key: 'refund.create', risk_tier: 'write', recued_checks: [] }] }];
    const server = fakeServer({ unreadable: [`${operation_id}/broken`] });
    const { ctrl, row, openChecks } = mount(server, { inventory });
    await ctrl.refresh();
    expect(text(one(row(operation_id), OWNER_CHECKS_TOGGLE_ATTR))).toBe('▸ Checks: Recued\'s 0, yours 0, 1 unreadable');
    expect(text(one(openChecks(operation_id), OWNER_CHECK_UNREADABLE_ATTR))).toBe(
      'A check you wrote cannot be read, so it refuses every call until you remove it: broken.');
    one(row(operation_id), OWNER_CHECK_REMOVE_ATTR, 'broken').click();
    await flush();
    expect(server.rpc.remove).toHaveBeenCalledWith({ ingredient_id, operation_id, check_id: 'broken' });
    expect(find(row(operation_id), OWNER_CHECK_UNREADABLE_ATTR)).toBeUndefined();
  });

  it('on a page that cannot write, the block opens and changes nothing', async () => {
    const server = fakeServer({ checks: [FINANCE] });
    const { ctrl, openChecks } = mount(server, { readOnly: true });
    await ctrl.refresh();
    const opened = openChecks();
    for (const attr of [OWNER_CHECK_ADD_ATTR, OWNER_CHECK_TURN_OFF_ATTR, OWNER_CHECK_TEST_OPEN_ATTR, OWNER_CHECK_REMOVE_ATTR]) {
      expect(all(opened, attr).length).toBeGreaterThan(0);
      expect(all(opened, attr).every((button) => button.hasAttribute('disabled'))).toBe(true);
    }
    expect(server.rpc.write).not.toHaveBeenCalled();
  });
});

describe('D-410 ruling 16, part 5b — choosing a recipe of the owner\'s as a check\'s evidence', () => {
  const BUDGET: OwnerCheckRecipeOption = { recipe_id: 'budget-left', name: 'Budget left this month', sections: ['Budget'],
    settings: ['team', 'month', 'region'] };

  it('offers the recipes the server proved, once; its output, and each setting from the call or written', async () => {
    const server = fakeServer({ recipes: [BUDGET, { recipe_id: 'two', name: 'Two outputs', sections: ['A', 'B'], settings: [] }] });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'Budget');
    // The fake page takes any value a select is given: what it offers is asserted, as a browser would refuse the rest.
    expect(field('kind').children.map((option) => [option.getAttribute('value'), option.textContent])).toEqual([
      ['op', 'One of a pack\'s reads'], ['mail_fact', 'An email from people you name'], ['recipe', 'A recipe of yours that only reads'],
      ['person', 'A colleague\'s yes, by email']]);
    fire(field('kind'), 'change', 'recipe');
    expect(text(one(row(), OWNER_CHECKS_ATTR))).toContain('Reading your recipes…');
    await flush();
    expect(field('recipe').children.map((option) => option.textContent)).toEqual(['Choose a recipe…', 'Budget left this month', 'Two outputs']);
    fire(field('recipe'), 'change', 'budget-left');
    // Its one output is chosen for the owner.
    expect(field('section').value).toBe('Budget');
    fire(field('setting.team.call'), 'input', 'body.team');
    fire(field('setting.month.value'), 'input', '2026-12');
    fire(field('match.0.kind'), 'change', 'at_most');
    fire(field('match.0.call'), 'input', 'body.amount');
    fire(field('match.0.source'), 'input', 'left');
    fire(field('match.0.currency'), 'input', 'usd');
    const each = field('each_read');
    each.checked = true;
    fire(each, 'change');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.recipes).toHaveBeenCalledTimes(1);
    // A setting left blank is the recipe's own default.
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: {
      check_id: 'budget', name: 'Budget', each_read: true,
      matches: [{ kind: 'at_most', call: 'body.amount', source: 'left', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } }],
      source: { kind: 'recipe', recipe_id: 'budget-left', section: 'Budget', config: { team: 'body.team', month: { value: '2026-12' } } },
    } });
    expect(text(one(row(), OWNER_CHECK_ATTR, 'budget'))).toContain('Reads the recipe budget-left\'s "Budget"');
    // Read once while the page lives: choosing a recipe again asks nothing; after the page is read again, it does.
    one(row(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('kind'), 'change', 'recipe');
    fire(field('kind'), 'change', 'op');
    fire(field('kind'), 'change', 'recipe');
    await flush();
    expect(server.rpc.recipes).toHaveBeenCalledTimes(1);
    await ctrl.refresh();
    fire(field('kind'), 'change', 'op');
    fire(field('kind'), 'change', 'recipe');
    await flush();
    expect(server.rpc.recipes).toHaveBeenCalledTimes(2);
  });

  it('ruling 18: says a recipe asks an AI at every call, and that an output whose record an AI chose must be tied to the call', async () => {
    const PICKS: OwnerCheckRecipeOption = { recipe_id: 'ai-picks', name: 'The bill an email means', sections: ['Approval', 'Raw'],
      settings: ['note'], selected_sections: ['Approval'], asks_ai: true };
    const server = fakeServer({ recipes: [BUDGET, PICKS] });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('kind'), 'change', 'recipe');
    await flush();
    fire(field('recipe'), 'change', 'budget-left');
    expect(find(row(), OWNER_CHECK_ASKS_AI_ATTR)).toBeUndefined();
    expect(find(row(), OWNER_CHECK_AI_SELECTED_ATTR)).toBeUndefined();
    fire(field('recipe'), 'change', 'ai-picks');
    expect(text(one(row(), OWNER_CHECK_ASKS_AI_ATTR, 'ai-picks')))
      .toBe('This recipe asks an AI at every call it checks: one model call each time, on your free AI or your own key.');
    // Two outputs, none chosen yet; then one no AI chose; then the one it did.
    expect(find(row(), OWNER_CHECK_AI_SELECTED_ATTR)).toBeUndefined();
    fire(field('section'), 'change', 'Raw');
    expect(find(row(), OWNER_CHECK_AI_SELECTED_ATTR)).toBeUndefined();
    fire(field('section'), 'change', 'Approval');
    expect(text(one(row(), OWNER_CHECK_AI_SELECTED_ATTR, 'Approval'))).toBe('An AI step in this recipe chose which record this '
      + 'output shows. Compare one of its values with the same value of the call (its payee, its order), so the record stays '
      + 'tied to the call.');
  });

  it('says when none of the owner\'s recipes can be one, and when they could not be read', async () => {
    const none = fakeServer({ recipes: [] });
    const first = mount(none);
    await first.ctrl.refresh();
    one(first.openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(first.field('kind'), 'change', 'recipe');
    await flush();
    expect(text(one(first.row(), OWNER_CHECKS_ATTR))).toContain('None of your recipes can be a check\'s evidence yet');
    const failing = fakeServer({ recipesFail: { code: 'internal', message: 'The recipe store is locked.' } });
    const second = mount(failing);
    await second.ctrl.refresh();
    one(second.openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(second.field('kind'), 'change', 'recipe');
    await flush();
    expect(find(second.row(), OWNER_CHECK_ERROR_ATTR)).toBeDefined();
  });
});

describe('D-410 ruling 16, part 5c-1 — a colleague\'s yes on the op\'s row', () => {
  it('says whom it asks and how long an action waits, and offers no example test: theirs is a test ask', async () => {
    const boss: OwnerCheckRow = { check_id: 'boss', name: 'The boss\'s yes', ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h',
      source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'] } };
    const server = fakeServer({ checks: [boss, { ...boss, check_id: 'cfo', name: 'The CFO\'s yes',
      source: { kind: 'person', from: ['cfo@acme.test'], within_hours: 48 } }, { ...FINANCE, replaces: [] }] });
    const { ctrl, openChecks } = mount(server);
    await ctrl.refresh();
    const opened = openChecks();
    const item = one(opened, OWNER_CHECK_ATTR, 'boss');
    expect(text(item)).toContain('Asks boss@acme.test or cfo@acme.test to approve each action, and waits up to 24 hours for a reply.');
    expect(text(one(opened, OWNER_CHECK_ATTR, 'cfo'))).toContain('Asks cfo@acme.test to approve each action, and waits up to 48 hours');
    // Ruling 22, step 2 — set up by its practice, which has not gone to them yet.
    expect(text(one(item, OWNER_CHECK_STANDING_ATTR))).toBe(
      'Not set up: its practice has not gone to them yet. Send it: the first Approve sets this check up.');
    expect(find(item, OWNER_CHECK_TEST_OPEN_ATTR)).toBeUndefined();
    expect(find(one(opened, OWNER_CHECK_ATTR, 'finance-approval'), OWNER_CHECK_TEST_OPEN_ATTR)).toBeDefined();
    // It is removed as any check is.
    one(item, OWNER_CHECK_REMOVE_ATTR).click();
    await flush();
    expect(server.rpc.remove).toHaveBeenCalledWith(expect.objectContaining({ check_id: 'boss' }));
  });
});

describe('D-410 ruling 16, part 5c-3 — adding a colleague\'s yes on the op\'s row', () => {
  it('asks who may approve and how long an action waits, compares nothing, and writes exactly that', async () => {
    const server = fakeServer();
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'The boss\'s yes');
    fire(field('kind'), 'change', 'person');
    // They see the action whole: nothing of the call is compared, and no id is named.
    for (const name of ['match.0.source', 'match.0.call', 'evidence_id', 'each_read', 'type']) {
      expect(find(row(), OWNER_CHECK_FIELD_ATTR, name), name).toBeUndefined();
    }
    expect(find(row(), OWNER_CHECK_ROW_ADD_ATTR, 'match')).toBeUndefined();
    expect(text(one(row(), OWNER_CHECK_FORM_ATTR, 'add'))).toContain(
      'Their reply counts only from their own address, when their email domain proves it by DMARC; you cannot answer for them. '
      + 'If one writes something else, such as a question, you are told, and the action keeps waiting.');
    // Ruling 22, step 2 — told before writing it that it sends their practice.
    expect(text(one(row(), OWNER_CHECK_PRACTICE_NOTE_ATTR))).toBe('Writing it sends each of them a practice ask now: approving it '
      + 'does nothing, and the first Approve sets this check up. Until then, actions it guards already wait for their yes.');
    fire(field('from'), 'input', 'boss@acme.test, cfo@acme.test');
    fire(field('within_hours'), 'input', '48');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: {
      check_id: 'the-boss-s-yes', name: 'The boss\'s yes',
      source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 48 },
    } });
    expect(text(one(row(), OWNER_CHECK_ATTR, 'the-boss-s-yes'))).toContain(
      'Asks boss@acme.test or cfo@acme.test to approve each action, and waits up to 48 hours for a reply.');
  });

  it('with no wait written it waits as long as Recued does; standing in for Recued\'s checks, it is written past the warning', async () => {
    const server = fakeServer();
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'CFO');
    fire(field('kind'), 'change', 'person');
    expect(field('within_hours').getAttribute('placeholder') ?? text(row())).toContain('blank: 24');
    fire(field('from'), 'input', 'cfo@acme.test');
    const box = field('replaces.payee');
    box.checked = true;
    fire(box, 'change');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    const said: OwnerCheckInput = { check_id: 'cfo', name: 'CFO', replaces: ['payee'], source: { kind: 'person', from: ['cfo@acme.test'] } };
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: said });
    expect(text(one(one(row(), OWNER_CHECK_FORM_ATTR, 'add'), OWNER_CHECK_WORDS_ATTR))).toBe(WARNING);
    one(row(), OWNER_CHECK_CONFIRM_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check: said, confirm: true });
  });
});

describe('D-410 ruling 16, part 5c-3 — a colleague\'s yes is tested by a test ask', () => {
  const BOSS_CHECK: OwnerCheckRow = { check_id: 'boss', name: 'The boss\'s yes', ingredient_id: SLUG, operation_id: OP_ID, terms_hash: 'h',
    source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'] } };
  const WAITS = NOW + 24 * 3_600_000;
  const personTest = (over: Partial<StoredOwnerCheckTest['result']>, proven = false): StoredOwnerCheckTest => ({
    ingredient_id: SLUG, operation_id: OP_ID, check_id: 'boss', definition_hash: 'd', proven, at: NOW,
    result: { proven, tried: [], cannot: [], colleagues: [{ address: 'boss@acme.test' }, { address: 'cfo@acme.test' }], ...over },
  });

  it('sends its practice, with no example to give, and says the first Approve sets it up', async () => {
    const server = fakeServer({ checks: [BOSS_CHECK] });
    server.rpc.test.mockImplementationOnce(async () => ({ test: personTest({ waits_until: WAITS }) }));
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    const item = one(openChecks(), OWNER_CHECK_ATTR, 'boss');
    expect(text(one(item, OWNER_CHECK_TEST_ASK_ATTR))).toBe('Send its practice');
    one(item, OWNER_CHECK_TEST_ASK_ATTR).click();
    await flush();
    expect(server.rpc.test).toHaveBeenCalledWith({ ingredient_id: SLUG, operation_id: OP_ID, check_id: 'boss' });
    // No example form: nothing of the call to give.
    expect(find(row(), OWNER_CHECK_TEST_SUBMIT_ATTR)).toBeUndefined();
    const result = one(one(row(), OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_TEST_RESULT_ATTR);
    expect(result.getAttribute(OWNER_CHECK_TEST_RESULT_ATTR)).toBe('waiting');
    expect(text(result)).toBe('Its practice went to boss@acme.test and cfo@acme.test: the first Approve from their own address '
      + 'sets this check up.');
  });

  it('ruling 22, step 2: says where it stands: setting up for whom, set up by whom, or ended with no Approve, and whose', async () => {
    const server = fakeServer({ checks: [
      { ...BOSS_CHECK, test: personTest({ waits_until: WAITS, colleagues: [{ address: 'boss@acme.test', answer: 'no' },
        { address: 'cfo@acme.test', undelivered: 'the mailbox could not send' }] }) },
      { ...BOSS_CHECK, check_id: 'passed', name: 'Passed', test: { ...personTest({ colleagues: [{ address: 'boss@acme.test', answer: 'yes' },
        { address: 'cfo@acme.test' }] }, true), check_id: 'passed' }, tested: true },
      { ...BOSS_CHECK, check_id: 'declined', name: 'Declined', test: { ...personTest({ colleagues: [
        { address: 'boss@acme.test', answer: 'yes' }, { address: 'cfo@acme.test', answer: 'no' }] }, true), check_id: 'declined' },
      tested: true },
      { ...BOSS_CHECK, check_id: 'failed', name: 'Failed', test: { ...personTest({ colleagues: [{ address: 'boss@acme.test', answer: 'no' },
        { address: 'cfo@acme.test', lapsed: true }] }), check_id: 'failed' } },
    ] });
    const { ctrl, openChecks } = mount(server);
    await ctrl.refresh();
    const opened = openChecks();
    const standing = (check_id: string): string => text(one(one(opened, OWNER_CHECK_ATTR, check_id), OWNER_CHECK_STANDING_ATTR));
    expect(standing('boss')).toBe('Setting up: waiting for cfo@acme.test to approve its practice, until '
      + `${new Date(WAITS).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. `
      + 'So far, boss@acme.test declined; it could not be emailed to cfo@acme.test: the mailbox could not send. '
      + 'Actions it guards already wait for their yes.');
    expect(standing('passed')).toBe('Set up: boss@acme.test approved its practice. cfo@acme.test has not answered theirs yet.');
    expect(standing('declined')).toBe('Set up: boss@acme.test approved its practice. cfo@acme.test declined: they will not '
      + 'approve these.');
    expect(standing('failed')).toBe('Not set up: its practice ended with no Approve. boss@acme.test declined; cfo@acme.test did not '
      + 'answer in time. Send it again, or write the check to ask someone else.');
    // Sent again by hand only once it ended with no Approve: one that waits, or set it up, is left as it is.
    expect(find(one(opened, OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_TEST_ASK_ATTR)).toBeUndefined();
    expect(find(one(opened, OWNER_CHECK_ATTR, 'passed'), OWNER_CHECK_TEST_ASK_ATTR)).toBeUndefined();
    expect(text(one(one(opened, OWNER_CHECK_ATTR, 'failed'), OWNER_CHECK_TEST_ASK_ATTR))).toBe('Send the practice again');
  });

  it('says whose reply to its test ask could not be read, and what was read (2026-12-05)', async () => {
    const server = fakeServer({ checks: [
      { ...BOSS_CHECK, test: personTest({ waits_until: WAITS, colleagues: [{ address: 'boss@acme.test',
        unread: { at: NOW, text: 'approve\n____________\nFrom: Recued' } }, { address: 'cfo@acme.test' }] }) },
    ] });
    const { ctrl, openChecks } = mount(server);
    await ctrl.refresh();
    expect(text(one(one(openChecks(), OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_STANDING_ATTR)))
      .toBe('Setting up: waiting for boss@acme.test and cfo@acme.test to approve its practice, until '
        + `${new Date(WAITS).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. `
        + 'So far, the reply from boss@acme.test could not be read as an answer: “approve ____________ From: Recued”. '
        + 'Actions it guards already wait for their yes.');
  });

  it('offers none for a check a pack update set aside, until it is written again', async () => {
    const server = fakeServer({ checks: [{ ...BOSS_CHECK, stale: true }] });
    const { ctrl, openChecks } = mount(server);
    await ctrl.refresh();
    expect(find(one(openChecks(), OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_TEST_ASK_ATTR)).toBeUndefined();
  });

  it('the sent line gives way once the listing has their answers: the standing then says it vouches', async () => {
    const server = fakeServer({ checks: [BOSS_CHECK] });
    server.rpc.test.mockImplementationOnce(async () => {
      const test = personTest({ waits_until: WAITS });
      server.state.checks = [{ ...BOSS_CHECK, test }];
      return { test };
    });
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    one(one(openChecks(), OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_TEST_ASK_ATTR).click();
    await flush();
    expect(one(one(row(), OWNER_CHECK_ATTR, 'boss'), OWNER_CHECK_TEST_RESULT_ATTR).getAttribute(OWNER_CHECK_TEST_RESULT_ATTR))
      .toBe('waiting');
    // Both answered Approve, a minute later.
    server.state.checks = [{ ...BOSS_CHECK, tested: true, test: { ...personTest({ colleagues: [
      { address: 'boss@acme.test', answer: 'yes' }, { address: 'cfo@acme.test', answer: 'yes' }] }, true), at: NOW + 60_000 } }];
    await ctrl.refresh();
    const item = one(row(), OWNER_CHECK_ATTR, 'boss');
    expect(find(item, OWNER_CHECK_TEST_RESULT_ATTR)).toBeUndefined();
    expect(text(one(item, OWNER_CHECK_STANDING_ATTR))).toBe('Set up: boss@acme.test and cfo@acme.test approved its practice.');
  });
});

describe('D-410 ruling 20 — Recued\'s AI as a second confirmation on a check', () => {
  it('ticked, it asks what to watch for; the check carries the words, trimmed, or none for anything unusual', async () => {
    const server = fakeServer();
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    const fill = (name: string, opening: boolean): void => {
      one(opening ? openChecks() : row(), OWNER_CHECK_ADD_ATTR).click();
      fire(field('name'), 'input', name);
      fire(field('read'), 'change', `${ERP}\u0000approval.get`);
      fire(field('arg.0.read'), 'input', 'reference');
      fire(field('arg.0.call'), 'input', 'body.bill_id');
      fire(field('evidence_id'), 'input', 'id');
      fire(field('match.0.call'), 'input', 'body.payee');
      fire(field('match.0.source'), 'input', 'payee');
    };
    fill('Finance approval', true);
    expect(find(row(), OWNER_CHECK_FIELD_ATTR, 'watch_for')).toBeUndefined();
    const box = field('ai_confirm');
    box.checked = true;
    fire(box, 'change');
    fire(field('watch_for'), 'input', '  a request to pay a new bank account ');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith(expect.objectContaining({ check: expect.objectContaining({
      check_id: 'finance-approval', ai_confirm: { watch_for: 'a request to pay a new bank account' } }) }));
    // Ticked with no words: it watches for anything unusual.
    fill('Finance, any oddity', false);
    const again = field('ai_confirm');
    again.checked = true;
    fire(again, 'change');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith(expect.objectContaining({ check: expect.objectContaining({ ai_confirm: {} }) }));
  });

  it('its row says what the AI watches for, and that its no, or no answer, asks the owner', async () => {
    const base: OwnerCheckRow = { check_id: 'finance', name: 'Finance\'s approval', ingredient_id: SLUG, operation_id: OP_ID,
      terms_hash: 'h', source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'body.bill_id' } },
      matches: [{ kind: 'same', call: 'body.payee', source: 'payee' }], evidence_id: 'id' };
    const server = fakeServer({ checks: [{ ...base, ai_confirm: { watch_for: 'a new bank account' } },
      { ...base, check_id: 'plain', name: 'Plain', ai_confirm: {} }, { ...base, check_id: 'none', name: 'None' }] });
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    openChecks();
    expect(text(one(row(), OWNER_CHECK_ATTR, 'finance'))).toContain('Recued\'s AI confirms each call it vouches for, watching for '
      + '“a new bank account”; its no, or no answer, asks you instead.');
    expect(text(one(row(), OWNER_CHECK_ATTR, 'plain'))).toContain('watching for anything unusual');
    expect(text(one(row(), OWNER_CHECK_ATTR, 'none'))).not.toContain('Recued\'s AI');
  });
});

describe('D-410 ruling 21 — a fallback chain on the op\'s row', () => {
  const base: OwnerCheckRow = { check_id: 'emailed', name: 'Finance\'s emailed approval', ingredient_id: SLUG, operation_id: OP_ID,
    terms_hash: 'h', source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'body.bill_id' } },
    matches: [{ kind: 'same', call: 'body.payee', source: 'payee' }], evidence_id: 'id' };

  it('offers the op\'s other checks to try when one finds nothing, and the check carries the one chosen', async () => {
    const server = fakeServer({ checks: [base, { check_id: 'off', name: 'Payee check off', ingredient_id: SLUG, operation_id: OP_ID,
      terms_hash: 'h', replaces: ['payee'] }] });
    const { ctrl, row, field, openChecks } = mount(server);
    await ctrl.refresh();
    one(openChecks(), OWNER_CHECK_ADD_ATTR).click();
    fire(field('name'), 'input', 'Finance approval');
    fire(field('read'), 'change', `${ERP}\u0000approval.get`);
    fire(field('arg.0.read'), 'input', 'reference');
    fire(field('arg.0.call'), 'input', 'body.bill_id');
    fire(field('evidence_id'), 'input', 'id');
    fire(field('match.0.call'), 'input', 'body.payee');
    fire(field('match.0.source'), 'input', 'payee');
    // A check that reads nothing (Recued's turned off) is no fallback.
    expect(field('fallback').children.map((option) => [option.getAttribute('value'), option.textContent])).toEqual([
      ['', 'Nothing more: the call is refused'], ['emailed', 'Finance\'s emailed approval']]);
    expect(text(row())).toContain('A colleague is asked last, whatever the order, and their no ends it.');
    fire(field('fallback'), 'change', 'emailed');
    one(row(), OWNER_CHECK_SUBMIT_ATTR).click();
    await flush();
    expect(server.rpc.write).toHaveBeenLastCalledWith(expect.objectContaining({ check: expect.objectContaining({
      check_id: 'finance-approval', fallback: 'emailed' }) }));
  });

  it('a check\'s row names the check it tries when it finds nothing', async () => {
    const server = fakeServer({ checks: [base, { ...base, check_id: 'finance', name: 'Finance\'s approval', fallback: 'emailed' }] });
    const { ctrl, row, openChecks } = mount(server);
    await ctrl.refresh();
    openChecks();
    expect(text(one(row(), OWNER_CHECK_ATTR, 'finance'))).toContain('If it finds nothing, it tries “Finance\'s emailed approval”.');
    expect(text(one(row(), OWNER_CHECK_ATTR, 'emailed'))).not.toContain('If it finds nothing');
  });
});

