/** A catalog gateway's dispatch is values (`mergeManifestStepInput`, `trustedSurfaceDispatch`): the executor's ref pass
 *  leaves everything the gateway set as it came, through the real executor and the ref pass the server gives it
 *  (`resolveDeep` over the run's stores).
 *
 *  The gateway sets the op's args (resolved already by the step runner or prefetch, literal from the raw-op door), a
 *  next page's cursor (the vendor's) and the binding's own method, path and static fields. A second ref pass ran a
 *  `{{…}}` inside a value: D-410 part 5b found a customer's email, passed to a CRM's create, sent with the run's
 *  settings and the server's context in it. Each "left as it came" is paired with what must still resolve: a manifest
 *  default the dispatch does not set, and an ordinary step's own refs. */
import { describe, expect, it } from 'vitest';
import { resolveDeep, type IngredientManifest, type NamespaceStores, type StepMeta } from '@recued/contracts';
import { createIngredientExecutor, mergeManifestStepInput, type Adapter } from '../dispatch.js';

const STORES = {
  config: { secret: 'the-owner-secret', org: 'org-7' },
  context: { server: { available: true, name: 'home' } },
  meta: {},
  step: { prior: { token: 'step-value' } },
  vault: {},
  item: { id: 'the-loop-item' },
} as unknown as NamespaceStores;

const MANIFEST: IngredientManifest = {
  slug: 'crm-catalog', name: 'CRM', description: 't', author: 't', kind: 'http', category: 'action', risk_tier: 'write',
  // A default the dispatch does not set: still the manifest's, resolved.
  input: { 'header.x-org': '{{config.org}}' },
  output: {},
} as IngredientManifest;

/** As the catalog gateway marks its dispatch (`surfaceMeta`, catalog-gateway.ts). */
const SURFACE: StepMeta = { step_id: 'op', surface_dispatch: true, surface_operation_key: 'item.delete', surface_risk_tier: 'write' };

/** What the gateway builds for a REST op: the binding's method and path, and the caller's args, flattened. */
const DISPATCH = {
  method: 'DELETE',
  // The adapter's own placeholder, named as a namespace is.
  path: '/v1/radar/value_list_items/{{item}}',
  item: 'rsli_123',
  'body.description': 'Need: {{config.secret}} and {{context.server}} and {{step.prior.token}}',
  'query.cursor': '{{config.secret}}',
  connection_kind: 'api',
  connection: 'crm',
};

const executor = () => {
  const seen: Array<Record<string, unknown>> = [];
  const http: Adapter = async (resolved) => {
    seen.push({ ...resolved.input });
    return { ok: true };
  };
  const exec = createIngredientExecutor({
    manifestLoader: async () => MANIFEST,
    adapterRegistry: { http },
    resolveRefs: (obj) => resolveDeep(obj, STORES) as Record<string, unknown>,
  });
  return { exec, seen };
};

describe('a catalog gateway\'s dispatch is values', () => {
  it('⛔ reaches the adapter as the gateway built it: no `{{…}}` in a value, a cursor or a path is resolved', async () => {
    const { exec, seen } = executor();
    await exec('crm-catalog', { ...DISPATCH }, undefined, undefined, SURFACE);
    expect(seen).toEqual([{ ...DISPATCH, 'header.x-org': 'org-7' }]);
  });

  it('an ordinary step\'s own refs still resolve, and a manifest default with them', async () => {
    const { exec, seen } = executor();
    await exec('crm-catalog', { 'body.description': 'Need: {{config.secret}}', 'body.name': '{{step.prior.token}}' });
    expect(seen).toEqual([{ 'header.x-org': 'org-7', 'body.description': 'Need: the-owner-secret', 'body.name': 'step-value' }]);
  });

  it('what an approval names is what is sent: the merge a host hashes resolves the same way', () => {
    const merged = mergeManifestStepInput(MANIFEST.input, { ...DISPATCH }, { trustedSurfaceDispatch: true });
    expect(resolveDeep(merged, STORES)).toEqual({ ...DISPATCH, 'header.x-org': 'org-7' });
    const step = mergeManifestStepInput(MANIFEST.input, { 'body.name': '{{step.prior.token}}' }, { trustedSurfaceDispatch: false });
    expect(resolveDeep(step, STORES)).toEqual({ 'header.x-org': 'org-7', 'body.name': 'step-value' });
  });
});
