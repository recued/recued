/** D-247 D15 — the install picker's disclosure, resolved SERVER-side.
 *
 *  ⛔⛔ THE MANIFEST CANNOT ANSWER THIS. `chat_exposed` lives on the recipe BODY,
 *  and 0 of 2,310 shipped refs across 340 packs carry one — a picker reasoning
 *  from the manifest alone can show a COUNT and cannot say WHICH. So the preview
 *  runs `resolvePackRecipeBodies`, the SAME function the install runs, because
 *  a preview that named a different set from the one the install enables is worse
 *  than no preview: the owner would have consented to a list that was never true.
 *
 *  ⛔ AND THERE IS NO PRECISE-LOOKING FALLBACK. Unresolvable ⇒ `resolved: false`
 *  and the picker renders nothing. A count it cannot verify is the
 *  assurance-shaped non-assurance this substrate refuses. */

import { describe, expect, it } from 'vitest';
import { buildPackInstallPreview, recipeTopRisk } from '../pack-install-preview.js';

const recipe = (
  recipe_id: string,
  chat_exposed: boolean,
  steps: unknown[] = [{ id: 's', op: 'core.mail.send', input: {} }],
) => ({
  recipe_id, version: 1, ttl: 300, chat_exposed,
  metadata: { name: `The ${recipe_id}`, description: 'd', author: 'recued-core' },
  variables: {}, prefetch_steps: [], steps, output: { sidebar: [] },
});

const manifest = (slugs: string[]) => ({
  pack_slug: 'fleet-money', publisher: 'recued-core', version: 1,
  name: 'Fleet Money', description: 'd',
  recipes: slugs.map((slug) => ({ slug, version: 1 })),
} as never);

const deps = (bodies: Record<string, unknown>) => ({
  recipeStore: { getBundled: (slug: string) => (bodies[slug] ?? null) as never },
  getManifest: () => undefined,
});

describe('D-247 D15 — buildPackInstallPreview', () => {
  it('names the recipes the install will ENABLE, and counts the hidden ones', async () => {
    // The copy names recipes, not a number: "3 recipes will be enabled" tells the
    // owner nothing they can act on; the names are what let them cancel.
    const out = await buildPackInstallPreview(manifest(['open', 'quiet']), deps({
      open: recipe('open', true),
      quiet: recipe('quiet', false),
    }));
    expect(out.resolved).toBe(true);
    expect(out.will_enable.map((r) => r.recipe_id)).toEqual(['open']);
    expect(out.will_enable[0]!.name).toBe('The open');
    expect(out.hidden_count).toBe(1);
    // …and what every one of them is called: the page lists the hidden ones too, by the slug it was given.
    expect(out.recipe_names).toEqual([{ slug: 'open', name: 'The open' }, { slug: 'quiet', name: 'The quiet' }]);
  });

  it('classifies a single-op pass-through over a WRITE as an open adapter', async () => {
    // D10 — "grants core.mail.send (write) with no added constraint" is the same
    // statement as "grants this recipe", and the copy must say so.
    const out = await buildPackInstallPreview(manifest(['adapter']), deps({
      adapter: recipe('adapter', true, [{ id: 's', op: 'core.mail.send', input: {} }]),
    }));
    expect(out.will_enable[0]).toMatchObject({
      grant_class: 'open_adapter', top_risk: 'write',
    });
  });

  it('classifies a single-op pass-through over a READ as a read adapter', async () => {
    const out = await buildPackInstallPreview(manifest(['peek']), deps({
      peek: recipe('peek', true, [{ id: 's', op: 'core.mail.get', input: {} }]),
    }));
    expect(out.will_enable[0]).toMatchObject({ grant_class: 'read_adapter', top_risk: 'read' });
  });

  it('classifies a guarded or multi-op recipe as CONSTRAINING', async () => {
    const guarded = await buildPackInstallPreview(manifest(['guarded']), deps({
      guarded: recipe('guarded', true, [
        { id: 's', op: 'core.mail.send', input: {}, skip_when: '{{x}} is_null' },
      ]),
    }));
    expect(guarded.will_enable[0]!.grant_class).toBe('constraining');

    const multi = await buildPackInstallPreview(manifest(['multi']), deps({
      multi: recipe('multi', true, [
        { id: 'a', op: 'core.mail.get', input: {} },
        { id: 'b', op: 'core.mail.send', input: {} },
      ]),
    }));
    expect(multi.will_enable[0]!.grant_class).toBe('constraining');
    expect(multi.will_enable[0]!.top_risk).toBe('write');   // the HIGHEST, not the first
  });

  it('reports UNKNOWN rather than guessing when the closure is underivable', async () => {
    // A templated dispatch has no honest closure. A confident wrong label is
    // worse than an honest blank, because the owner acts on the sentence.
    const out = await buildPackInstallPreview(manifest(['dyn']), deps({
      dyn: recipe('dyn', true, [{ id: 's', ingredient: '{{config.slug}}', input: {} }]),
    }));
    expect(out.will_enable[0]).toMatchObject({ grant_class: 'unknown', top_risk: null });
  });

  it('⛔ an UNRESOLVABLE ref yields resolved:false, never a partial list', async () => {
    // The install itself fails on a ref whose body resolves to null, so the
    // preview inherits that failure mode rather than inventing an "unknown"
    // state — and the picker renders nothing rather than a count it cannot stand
    // behind.
    const out = await buildPackInstallPreview(manifest(['open', 'missing']), deps({
      open: recipe('open', true),
    }));
    expect(out).toEqual({ resolved: false, will_enable: [], hidden_count: 0 });
  });
});

/** D15.1 — a recipe's level is what the most it may do needs, over every step it can run. Until 2026-12-23 a pack's own
 *  actions had none before it was installed, so 429 of the 683 recipes the shipped packs offer were listed as "could not
 *  be determined", 211 of which only look, and 12 that change something were listed as reading. */
describe('D-247 D15.1 — what a recipe may do', () => {
  const actions: Record<string, 'read' | 'write' | 'destructive'> = {
    'recued-core.shed.list': 'read', 'recued-core.shed.add': 'write', 'recued-core.shed.empty': 'destructive',
  };
  const catalog = { slug: 'shed', risk_tier: 'destructive', operations: { list: { risk_tier: 'read' }, add: { risk_tier: 'write' } } };
  const risk = (steps: unknown[], rest: Record<string, unknown> = {}) => recipeTopRisk({ ...recipe('r', true, steps), ...rest } as never, {
    getManifest: (slug) => (slug === 'shed' ? catalog : slug === 'scale' ? { slug, risk_tier: 'read' } : undefined) as never,
    packActionRisk: (op) => actions[op],
  });
  const op = (id: string) => ({ id: 's', op: id, input: {} });

  it('reads its pack\'s own actions, which are in no catalog before the pack is installed', () => {
    expect(risk([op('recued-core.shed.list')])).toBe('read');
    expect(risk([op('recued-core.shed.list'), op('recued-core.shed.add')])).toBe('write');
    expect(risk([op('recued-core.shed.empty'), op('core.mail.get')])).toBe('destructive');
  });

  it('⛔ is unknown when ONE step is, whatever the others do', () => {
    expect(risk([op('core.mail.get'), op('somebody.else.unheard')])).toBeNull();
    expect(risk([op('core.mail.get'), { id: 's', ingredient: 'nobody-knows', input: {} }])).toBeNull();
    expect(risk([op('core.mail.get'), op('{{config.op}}')])).toBeNull();
  });

  it('D-437 — counts what an import saves with, which none of its steps says', () => {
    const imports = (save?: string) => ({ output: { sidebar: [], import: { rows: '{{step.s}}', next: null, ...(save !== undefined ? { save } : {}) } } });
    const reads = [op('recued-core.shed.list')];
    expect(risk(reads, imports('recued-core.shed.add'))).toBe('write');
    expect(risk(reads, imports('somebody.else.unheard'))).toBeNull();
    expect(risk(reads, imports())).toBe('read');
  });

  it('goes by the action a step calls, not by the catalog that holds it', () => {
    const call = (operation: unknown) => ({ id: 's', ingredient: 'shed', input: { operation, args: {} } });
    expect(risk([call('list')])).toBe('read');
    expect(risk([call('add')])).toBe('write');
    expect(risk([call('{{config.which}}')])).toBeNull();
    expect(risk([call('unheard')])).toBeNull();
    expect(risk([{ id: 's', ingredient: 'scale', input: {} }])).toBe('read');
  });

  it('counts the steps that run before it and when it wakes, and reads as looking when it calls nothing', () => {
    expect(risk([], { prefetch_steps: [op('recued-core.shed.add')] })).toBe('write');
    expect(risk([], { trigger_steps: [op('core.mail.send')] })).toBe('write');
    expect(risk([{ id: 's', transform: 'map' }, { id: 'g', guard: 'human-gate' }])).toBe('read');
  });

  it('is not hidden by a connection a step names', async () => {
    // It used to be "could not be determined" for a recipe whose step picks its connection from a setting.
    const out = await buildPackInstallPreview(manifest(['picky']), { ...deps({
      picky: recipe('picky', true, [{ ...op('core.mail.get'), connection: '{{config.account}}' }]),
    }), packActionRisk: (id) => actions[id] });
    expect(out.will_enable[0]).toMatchObject({ grant_class: 'read_adapter', top_risk: 'read', operation_ids: ['core.mail.get'] });
  });
});

// ──────────────────────────────────────────────────────────────────
// The composition root
// ──────────────────────────────────────────────────────────────────

/** ⛔⛔ THE TESTS ABOVE PASS `getManifest: () => undefined` AND SO TEST ONLY THE
 *  DEGRADED PATH — which is exactly what production was, silently, because
 *  `composePackInstallRpcDeps` never received the dep. `packs.install_preview`
 *  would have answered `grant_class: 'unknown'` for every recipe on every real
 *  server: the disclosure renders, and says nothing.
 *
 *  🔑 A stub that supplies a dep the composition root does not is not a test of
 *  the feature; it is a test of the stub. These assert the forwarding itself. */
describe('D-247 D15 — the preview deps reach the handler', () => {
  it('the composer forwards `getManifest` and `grantEntryStore`', async () => {
    const { composePackInstallRpcDeps } = await import(
      '../composition/bin/wire-pack-install-rpc-deps.js'
    );
    const getManifest = (): undefined => undefined;
    const grantEntryStore = {} as never;
    const { packInstallDeps } = composePackInstallRpcDeps({
      recipeStore: {} as never,
      getManifest,
      grantEntryStore,
    });
    expect(packInstallDeps?.getManifest).toBe(getManifest);
    expect(packInstallDeps?.grantEntryStore).toBe(grantEntryStore);
  });

  it('⛔ and `compose-rpc-context` actually SUPPLIES them', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(
      resolve(import.meta.dirname, '..', 'serve', 'compose-rpc-context.ts'),
      'utf-8',
    );
    // The composer being ABLE to forward is half the bug; being GIVEN something
    // is the other half. Anchored on the packs-install call, not the file.
    const call = src.slice(src.indexOf('composePackInstallRpcDeps({'));
    const packsCall = call.slice(0, call.indexOf('});') + 3);
    expect(packsCall).toMatch(/\bgetManifest:/);
    expect(packsCall).toMatch(/\bgrantEntryStore:/);
    expect(packsCall).toContain('executorConfig.manifests.get(slug)');
  });
});
