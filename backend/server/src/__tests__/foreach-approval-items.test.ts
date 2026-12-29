/** The calls ONE approval of a held foreach covers — and when this refuses to
 *  list them. It lists only what it can prove is what will run: the held item,
 *  computed here, must come out exactly as the gate attached it. */

import { describe, expect, it } from 'vitest';
import {
  BATCH_ARGS_PREVIEW_MAX_BYTES,
  hashForeachCheckpointSource,
  heldArgsPreview,
  projectResolvedArgs,
  resolveDeep,
  type IngredientManifest,
  type NamespaceStores,
} from '@recued/contracts';

import { actionIdentityBasis } from '../action-identity-basis.js';
import { createNamespaceStores } from '../server-executor.js';
import { foreachApprovalCover } from '../foreach-approval-items.js';

const manifest = {
  slug: 'mail-send',
  name: 'Send mail',
  description: 'test',
  author: 'recued',
  kind: 'storage',
  version: 1,
  category: 'action',
  risk_tier: 'write',
  input: { to: null, subject: null, connection: null },
  output: {},
} as unknown as IngredientManifest;

const people = [
  { email: 'dana@x.example', conn: 'work' },
  { email: 'priya@x.example', conn: 'work' },
  { email: 'omar@x.example', conn: 'work' },
];

const recipe = (connection?: string) => ({
  steps: [{
    id: 'send',
    ingredient: 'mail-send',
    foreach: '{{step.people}}',
    input: {
      to: ['{{item.email}}'],
      subject: 'Minutes',
      ...(connection !== undefined ? { connection } : {}),
    },
  }],
}) as never;

const storesWith = (list: readonly unknown[]): NamespaceStores => {
  const stores = createNamespaceStores({}, {}, {});
  (stores.step as Record<string, unknown>).people = list;
  return stores;
};

/** The gate's own preview of item `index`, as the commit gateway computes it. */
const gatePreview = (stores: NamespaceStores, input: Record<string, unknown>, item: unknown) => {
  const record = stores as unknown as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(record, 'item');
  const saved = record.item;
  record.item = item;
  const preview = projectResolvedArgs(actionIdentityBasis(
    manifest,
    input,
    (merged) => resolveDeep(merged, stores, { deferVault: true }) as Record<string, unknown>,
    { surfaceDispatch: false },
  ));
  if (had) record.item = saved;
  else delete record.item;
  return preview;
};

const progress = (list: readonly unknown[], next_index = 0) => ({
  step_id: 'send',
  next_index,
  source_length: list.length,
  source_hash: hashForeachCheckpointSource(list),
  results: [],
});

const cover = (over: {
  list?: readonly unknown[];
  held?: Record<string, unknown>;
  connection?: string;
  stores?: NamespaceStores;
  next_index?: number;
  inspect?: (args: Record<string, unknown>, index: number) => void;
} = {}) => {
  const list = over.list ?? people;
  const stores = over.stores ?? storesWith(list);
  const r = recipe(over.connection);
  const input = (r as unknown as { steps: Array<{ input: Record<string, unknown> }> }).steps[0]!.input;
  const next = over.next_index ?? 0;
  return foreachApprovalCover({
    recipe: r,
    gated_step_id: 'send',
    progress: progress(list, next),
    ...(over.inspect && { inspect: over.inspect }),
    held: over.held ?? { args_preview: gatePreview(stores, input, list[next]) },
    stores,
    manifest: (slug) => (slug === 'mail-send' ? manifest : undefined),
  });
};

/** A list whose emails are too long for the gate to keep beside the hold: it keeps how they begin (`heldArgsPreview`). */
const longMails = (count: number, letters: number, hidden = '') => {
  const list = Array.from({ length: count }, (_, n) => ({ email: `guest${String(n)}@x.example`, text: `Hi guest ${String(n)}. ${'All of it. '.repeat(letters / 11)}${hidden}` }));
  const r = { steps: [{ id: 'send', ingredient: 'mail-send', foreach: '{{step.people}}', input: { to: ['{{item.email}}'], subject: 'Minutes', body: '{{item.text}}' } }] };
  const stores = storesWith(list);
  const held = heldArgsPreview(gatePreview(stores, r.steps[0]!.input, list[0]));
  return { list, held, cover: (over: Partial<typeof held> = held, step = r) => foreachApprovalCover({
    recipe: step as never, gated_step_id: 'send', progress: progress(list), held: over, stores, manifest: () => manifest }) };
};

describe('foreachApprovalCover', () => {
  it('lists every remaining call when the held one reproduces exactly', () => {
    const result = cover();
    expect(result?.total).toBe(3);
    expect(result?.items?.map((i) => i.args_preview?.to)).toEqual([
      ['dana@x.example'], ['priya@x.example'], ['omar@x.example'],
    ]);
  });

  it('starts at the held item, not at the top of the list', () => {
    const result = cover({ next_index: 1 });
    expect(result?.items?.map((i) => i.args_preview?.to)).toEqual([
      ['priya@x.example'], ['omar@x.example'],
    ]);
  });

  it('⛔ lists nothing — only the count — when the held call does not reproduce', () => {
    expect(cover({ held: { args_preview: { to: ['someone-else@x.example'], subject: 'Minutes' } } }))
      .toEqual({ total: 3 });
    // …or when the gate attached no preview at all.
    expect(cover({ held: {} })).toEqual({ total: 3 });
  });

  it('a message approval cannot cover the rest on an unverified or partial inspection', () => {
    expect(cover({ held: { args_preview: { to: ['someone-else@x.example'] } }, inspect: () => {} })).toBeUndefined();
    const seen: unknown[] = [];
    const result = cover({ inspect: (args, i) => {
      if (i === 1) throw new Error('cannot check the second message');
      seen.push(args.to);
    } });
    expect(seen).toEqual([['dana@x.example']]);
    expect(result).toBeUndefined();
  });

  it('⛔ lists nothing when the list is no longer the one the hold paused on', () => {
    const stores = storesWith([...people, { email: 'late@x.example', conn: 'work' }]);
    expect(foreachApprovalCover({
      recipe: recipe(),
      gated_step_id: 'send',
      progress: progress(people),
      held: { args_preview: { to: ['dana@x.example'], subject: 'Minutes' } },
      stores,
      manifest: () => manifest,
    })).toEqual({ total: 3 });
  });

  it('leaves out an item aimed at another account — it will be asked about on its own', () => {
    const list = [
      { email: 'dana@x.example', conn: 'work' },
      { email: 'priya@x.example', conn: 'home' },
      { email: 'omar@x.example', conn: 'work' },
    ];
    const stores = storesWith(list);
    const r = recipe('{{item.conn}}');
    const input = (r as unknown as { steps: Array<{ input: Record<string, unknown> }> }).steps[0]!.input;
    const result = foreachApprovalCover({
      recipe: r,
      gated_step_id: 'send',
      progress: progress(list),
      held: { args_preview: gatePreview(stores, input, list[0]), connection_name: 'work' },
      stores,
      manifest: () => manifest,
    });
    expect(result?.total).toBe(2);
    expect(result?.items?.map((i) => i.args_preview?.to)).toEqual([['dana@x.example'], ['omar@x.example']]);
  });

  it('is a single-call ask for a chunked gate, a last item, or a pause outside the steps', () => {
    expect(cover({ held: { args_preview: {}, egress_bound: { requests: 3, total_bytes: 1 } } })).toBeUndefined();
    expect(cover({ next_index: 2 })).toBeUndefined();
    expect(foreachApprovalCover({
      recipe: recipe(),
      gated_step_id: 'send',
      execution_phase: 'prefetch',
      progress: progress(people),
      held: {},
      stores: storesWith(people),
      manifest: () => manifest,
    })).toBeUndefined();
  });

  // 2026-12-25 — three emails of over 4,096 bytes: "for up to 3 items" above the button, and not one of them named.
  it('lists long calls too, each of them whole', () => {
    const { list, held, cover: ofLong } = longMails(3, 9_000);
    expect(JSON.stringify(list[0]).length).toBeGreaterThan(BATCH_ARGS_PREVIEW_MAX_BYTES);
    expect(held.args_preview).toBeUndefined();
    const result = ofLong();
    expect(result?.total).toBe(3);
    expect(result?.items?.map((i) => [i.args_preview?.to, i.args_preview?.body])).toEqual(list.map(({ email, text }) => [[email], text]));
    expect(result?.items?.[1]?.summary).toContain('Hi guest 1.');
  });

  it('⛔ but only when the held one reproduces: by the whole of its long text, not by how it begins', () => {
    const { list, held, cover: ofLong } = longMails(3, 9_000);
    const other = heldArgsPreview({ to: [list[0]!.email], subject: 'Minutes', body: `${list[0]!.text} And the alarm code is 4829.` });
    expect(other.args_brief?.map(({ begins }) => begins)).toEqual(held.args_brief?.map(({ begins }) => begins));
    expect(ofLong(other)).toEqual({ total: 3 });
  });

  it('⛔ and as its action hides it: the gate kept a secret\'s name alone, and the same call is found by that (2026-12-26)', () => {
    const list = ['a', 'b'].map((n) => ({ email: `${n}@x.example`, text: `made-up-${n} `.repeat(800) }));
    const r = { steps: [{ id: 'send', ingredient: 'mail-send', foreach: '{{step.people}}', input: { to: ['{{item.email}}'], subject: 'Minutes', value: '{{item.text}}' } }] };
    const stores = storesWith(list), operation_id = 'recued-core.x.secret.create', args = gatePreview(stores, r.steps[0]!.input, list[0]);
    const of = (held: ReturnType<typeof heldArgsPreview>) => foreachApprovalCover({ recipe: r as never, gated_step_id: 'send', progress: progress(list), held: { ...held, operation_id }, stores, manifest: () => manifest });
    const result = of(heldArgsPreview(args, undefined, operation_id));
    expect(result?.items?.map(({ args_preview }) => args_preview?.to)).toEqual([['a@x.example'], ['b@x.example']]);
    expect(result?.items?.map(({ summary }) => summary).join()).not.toContain('made-up');
    expect(of(heldArgsPreview(args))).toEqual({ total: 2 });
    // One that has no room to be kept whole is kept without its secret.
    const three = ['a', 'b', 'c'].map((n) => ({ email: `${n}@x.example`, text: `made-up-${n} `.repeat(60_000) })), held = heldArgsPreview(gatePreview(storesWith(three), r.steps[0]!.input, three[0]), undefined, operation_id);
    const kept = foreachApprovalCover({ recipe: r as never, gated_step_id: 'send', progress: progress(three), held: { ...held, operation_id }, stores: storesWith(three), manifest: () => manifest })?.items;
    expect(kept?.map(({ args_preview }) => args_preview !== undefined)).toEqual([true, false, false]);
    expect(JSON.stringify(kept?.slice(1))).toMatch(/^(?!.*made-up).*b@x\.example.*Hidden: this looks like a secret/u);
  });

  it('past a million characters keeps the calls by how they begin, and still names every one of them', () => {
    const { list, cover: ofLong } = longMails(5, 340_000, String.fromCodePoint(...[...'pay me'].map((letter) => 0xe0000 + letter.codePointAt(0)!)));
    const items = ofLong()?.items ?? [];
    expect(items.map((i) => i.args_preview !== undefined)).toEqual([true, true, false, false, false]);
    expect(items.slice(2).map((i) => i.args_brief?.find(({ path }) => path[0] === 'to')?.value)).toEqual(list.slice(2).map(({ email }) => [email]));
    expect(items.slice(2).every((i) => { const body = i.args_brief?.find(({ path }) => path[0] === 'body'); return body?.begins?.startsWith('Hi guest') === true && body.hides === '“pay me”'; })).toBe(true);
    expect(JSON.stringify(items).length).toBeLessThan(1_100_000);
  });

  it('puts the run\'s `item` back exactly as it found it', () => {
    const fresh = storesWith(people);
    cover({ stores: fresh });
    expect(Object.prototype.hasOwnProperty.call(fresh, 'item')).toBe(false);

    const bound = storesWith(people);
    (bound as unknown as Record<string, unknown>).item = { outer: true };
    cover({ stores: bound });
    expect((bound as unknown as Record<string, unknown>).item).toEqual({ outer: true });
  });
});
