/** D-410 slice 12d, what the owner sees, its third step — a store-orders automation's What it does through the server's
 *  own wiring, as compose-listeners composes it (`aiAutomationStoreOrdersInputs`): the store its sweep would follow, as
 *  the sweep decides it, read by the page that says it. On this server no Shopify pack is installed, so it says it reads
 *  no order, and why. Found writing it: compose-listeners said "the composed test's server takes the same function"
 *  while this test's server took none. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecipeDefinition } from '@recued/contracts';
import { createDish } from '../dish-handler.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const STORE: RecipeDefinition = {
  recipe_id: 'd410-follow-orders',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Follow orders', description: 'Follows a store\'s orders.', author: 'recued-core', supported_platforms: [],
    ai_automation: { version: 2, works: 'store_orders' },
  },
  variables: {},
  prefetch_steps: [],
  steps: [{ id: 'none', transform: 'template', template: 'no orders here' }],
  output: { render: [{ type: 'summary', source: 'step.none' }], sidebar: [] },
} as RecipeDefinition;

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
  vi.unstubAllEnvs();
});

const boot = async () => {
  const f = await bootMailFactsServer([], { aiAutomation: {} });
  closers.push(f.close);
  f.storage.recipeStore.save(STORE, 'recued-core', 'inline');
  const { dish } = createDish(f.dishDeps, {
    recipe_id: STORE.recipe_id, publisher_id: 'recued-core', config_overlay: {},
    ai_automation: { switched_over: true, grid: { preset: 'balanced' }, store_orders: { send_within_days: 2 } },
  });
  return { f, dish, service: f.automation!.service };
};

describe('D-410 slice 12d, what you see, its third step — a store-orders automation\'s page through the server\'s own wiring', () => {
  it('⛔ compose-listeners and this test\'s server take the same store-orders wiring: the test server\'s is not a copy', () => {
    const wiring = [
      '\\.\\.\\.aiAutomationStoreOrdersInputs\\(\\{',
      'executeDeps: \\(\\) => execution\\.executeDeps,',
      'manifestOf: \\(?slug\\)? => execution\\.executorConfig\\.manifests\\.get\\(slug\\) \\?\\? undefined,',
      '\\}\\),',
    ].join('\\s*');
    const listeners = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const call = listeners.indexOf('composeAiAutomation({');
    expect(call).toBeGreaterThan(-1);
    expect(listeners.slice(call)).toMatch(new RegExp(wiring, 'u'));
    const helper = readFileSync(fileURLToPath(new URL('./helpers/mail-facts-live-server.ts', import.meta.url)), 'utf8');
    expect(helper.slice(helper.indexOf('composeAiAutomation({'))).toMatch(new RegExp(wiring, 'u'));
  });

  it('says what it would read, that it reads no order with Shopify\'s pack not installed, and its days, nothing of mail', async () => {
    const { dish, service } = await boot();
    const what = await service.whatItDoes(dish.dish_id);
    expect(what?.sections.map((section) => section.key)).toEqual(['reads', 'on_its_own', 'tells_you', 'missing']);
    const lines = Object.fromEntries(what!.sections.flatMap((section) => section.lines).map((line) => [line.key, line.text]));
    expect(lines.source).toBe('Shopify\'s pack is not installed, so it reads no order. Install it from Packs.');
    expect(lines.notices).toBe('An order that needs you sends you a notice at once: one cancelled or refunded, or not sent'
      + ' within 2 days of its payment.');
    expect(lines.following).toBe('It follows no order now.');
    expect(what!.sections.flatMap((section) => section.lines).filter((line) => line.unreadable === true)).toEqual([]);
    expect(JSON.stringify(what)).not.toMatch(/email/iu);
  });

  it('is not on the Set up page, which lists email automations alone, as a paid-documents one is not', async () => {
    const { service } = await boot();
    const setup = await service.setup();
    expect(setup.automations.map((line) => line.recipe_id)).not.toContain(STORE.recipe_id);
  });
});
