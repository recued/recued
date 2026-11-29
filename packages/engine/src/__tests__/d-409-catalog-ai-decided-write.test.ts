/** D-409 slice 1 — the catalog gateway's half: a pack's write in a run the owner started by hand takes the AI's
 *  ceiling when the run marked its step as one an AI decided (`ctx.ai_decided_write_steps`), and only then.
 *  Harness cloned from `d-211-slice-1-override-replace-clamp.test.ts` (the real `runCatalogOperation`, a
 *  recording executor). */
import { describe, expect, it } from 'vitest';
import { isPreflightRequiredSignal } from '@recued/contracts';
import type {
  ApiExecutionBinding,
  IngredientManifest,
  PreflightRequiredSignal,
  ProviderSurfaces,
  StepMeta,
} from '@recued/contracts';

import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

/** A pack's write: a CRM change, say. It reaches others (a pack op declares no `reach`). */
const manifest: IngredientManifest = {
  slug: 'pub/cat', name: 'Catalog', description: '', author: 'pub', kind: 'connection', category: 'action',
  risk_tier: 'read', input: {}, output: {},
  operations: { x: { operation_id: 'pub/cat.x', risk_tier: 'write', groups: ['g'] } },
  surfaces: {
    api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' },
      executes: { x: { kind: 'rest', method: 'POST', path_template: '/x' } as ApiExecutionBinding } },
  } as ProviderSurfaces,
} as unknown as IngredientManifest;

/** The owner acting from the app: the `admin` ceiling, where a write relaxes. */
const ownerAppSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 't1' } as const;

const harness = (aiDecided?: ReadonlySet<string>) => {
  const calls: string[] = [];
  const ingredientExecutor: IngredientExecutor = async (slug) => { calls.push(slug); return { ok: true }; };
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'r1' } as never,
    stores: {} as never,
    ingredientExecutor,
    connectionProfileResolver: () => ({ allowed_operations: ['x'] }),
  };
  ctx.actor = 'user_self';
  ctx.contractScan = () => [];
  ctx.execution_source = ownerAppSource;
  if (aiDecided !== undefined) ctx.ai_decided_write_steps = aiDecided;
  const run = (step_id: string) => runCatalogOperation(ctx, manifest, 'pub/cat', { operation: 'x', connection: 'raw-connection' },
    'primary-connection', undefined, undefined, { step_id } as StepMeta);
  return { run, calls };
};

const rejectionOf = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return undefined;
  } catch (e) {
    return e;
  }
};

describe('D-409 — a pack\'s write an AI decided, in the owner\'s own run', () => {
  it('⛔ is held: the step the run marked takes the AI\'s ceiling', async () => {
    const h = harness(new Set(['push']));
    const caught = await rejectionOf(h.run('push'));
    expect(isPreflightRequiredSignal(caught)).toBe(true);
    expect((caught as PreflightRequiredSignal).risk_tier).toBe('write');
    expect(h.calls).toEqual([]);
  });

  it('goes as before for a step the run did not mark, and for a run that marked none', async () => {
    const marked = harness(new Set(['push']));
    await marked.run('note');
    expect(marked.calls).toHaveLength(1);
    const none = harness();
    await none.run('push');
    expect(none.calls).toHaveLength(1);
  });
});
