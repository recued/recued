/** D-410 slice 12g, its second part — the comments' sweep through the server's own wiring, as compose-listeners composes
 *  it (`aiAutomationCommentsInputs`). On this server no YouTube pack is installed, so a comments automation reads no
 *  channel, and a mail automation's dish is never one. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecipeDefinition } from '@recued/contracts';
import { createDish } from '../dish-handler.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const COMMENTS: RecipeDefinition = {
  recipe_id: 'd410-answer-comments',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Answer comments', description: 'Follows a channel\'s comments.', author: 'recued-core', supported_platforms: [],
    ai_automation: { version: 2, works: 'comments' },
  },
  variables: {},
  prefetch_steps: [],
  steps: [{ id: 'none', transform: 'template', template: 'no comments here' }],
  output: { render: [{ type: 'summary', source: 'step.none' }], sidebar: [] },
} as RecipeDefinition;

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
});

describe('D-410 slice 12g, its second part — the comments\' sweep through the server\'s own wiring', () => {
  it('⛔ compose-listeners and this test\'s server take the same comments wiring: the test server\'s is not a copy', () => {
    const wiring = [
      '\\.\\.\\.aiAutomationCommentsInputs\\(\\{',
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

  it('composes the sweep, which reads no channel while YouTube\'s pack is not installed, and opens no case', async () => {
    const f = await bootMailFactsServer([], { aiAutomation: {} });
    closers.push(f.close);
    f.storage.recipeStore.save(COMMENTS, 'recued-core', 'inline');
    createDish(f.dishDeps, {
      recipe_id: COMMENTS.recipe_id, publisher_id: 'recued-core', config_overlay: {},
      ai_automation: { switched_over: true, grid: { preset: 'balanced' } },
    });
    const sweep = f.automation!.comments?.sweep;
    expect(sweep).toBeDefined();
    await sweep!();
    const cases = f.storage.db!.prepare(`SELECT count(*) AS n FROM ai_automation_cases WHERE thread_key LIKE 'comment:%'`).get();
    expect(cases).toEqual({ n: 0 });
  });
});
