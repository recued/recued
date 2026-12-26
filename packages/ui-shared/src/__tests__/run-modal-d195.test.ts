import { describe, expect, it } from 'vitest';
import type {
  RecipeDefinition,
  ServerExecuteResponse,
  ServerRecipeListEntry,
} from '@recued/contracts';

import {
  initialRunModalState,
  renderRunModal,
  RUN_MODAL_CONTEXT_ATTR,
  RUN_MODAL_IDENTITY_ATTR,
  RUN_MODAL_RESULT_ATTR,
  runTargetGate,
} from '../run-modal/index.js';

const recipeDefinition = (): RecipeDefinition => ({
  recipe_id: 'reply-action',
  version: 1,
  ttl: 0,
  metadata: {
    name: 'Reply action',
    description: 'Draft a reply.',
    author: 'recued-core',
    supported_platforms: [],
    tags: [],
  },
  variables: { tone: { label: 'Tone', type: 'text' } },
  prefetch_steps: [],
  steps: [],
  output: {
    render: [{ type: 'text', source: '{{context.entity_id}}' }],
  },
  requires: ['read_memory'],
});

const recipeEntry = (): ServerRecipeListEntry => ({
  recipe_id: 'reply-action',
  publisher_id: 'recued-core',
  version: 1,
  recipe_hash: 'hash-reply-action',
  recipe: recipeDefinition(),
  source: 'pair-sync',
  installed_at: 1,
});

const executeResponse = (
  overrides: Partial<ServerExecuteResponse>,
): ServerExecuteResponse => ({
  recipe_id: 'reply-action',
  recipe_hash: 'hash-reply-action',
  success: true,
  output: { render: [], sidebar: [] },
  steps: [],
  errors: [],
  duration_ms: 7,
  ...overrides,
});

const caps = { canExecute: true, canSchedule: false, canTrigger: false };

describe('RunModal D-195 action review and status semantics', () => {
  it('preserves JSON-typed author context while assessing target fields', () => {
    const context = {
      entity_id: 42,
      review: { mode: 'draft', recipients: ['owner', 'legal'] },
      notify: true,
    };

    const gate = runTargetGate(recipeDefinition(), '{}', {}, context);

    expect(gate.assessment.ok).toBe(true);
    expect(gate.context).toEqual(context);
    expect(gate.context.entity_id).toBe(42);
    expect(gate.context.review).toEqual({
      mode: 'draft',
      recipients: ['owner', 'legal'],
    });
  });

  it('shows the true target identity plus config and typed context before run', () => {
    const state = {
      ...initialRunModalState('run', ''),
      config_text: '{\n  "tone": "warm"\n}',
      context_values: {
        entity_id: 42,
        review: { mode: 'draft' },
      },
    };

    const html = renderRunModal(state, recipeEntry(), caps);

    expect(html).toContain(RUN_MODAL_IDENTITY_ATTR);
    // The recipe's own name and its maker are in the open; the two codes stand folded beside them.
    expect(html).toContain('<h2 class="run-modal-title">Reply action</h2>');
    expect(html).toMatch(/Made by Recued\s*<details><summary>Technical details<\/summary>Recipe <code>reply-action<\/code> · Publisher <code>recued-core<\/code><\/details>/);
    // A value with a field shows in it; one without a field is said in words. No JSON is open.
    expect(html).toMatch(/data-var-key="tone"[\s\S]*?value="warm"/);
    expect(html).toContain('<li>Review: <span>Mode: draft</span></li>');
    expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
    expect(html).toContain('&quot;tone&quot;: &quot;warm&quot;');
    expect(html).toContain(RUN_MODAL_CONTEXT_ATTR);
    expect(html).toContain('&quot;entity_id&quot;: 42');
    expect(html).toContain('&quot;mode&quot;: &quot;draft&quot;');
    expect(html).toContain('<span class="run-modal-copy">Entity ID</span>');
    expect(html).toContain('Filled in for you');
  });

  it.each<[string, ServerExecuteResponse, string]>([
    ['completed', executeResponse({ success: true }), 'Run completed'],
    [
      'held',
      executeResponse({ success: false, awaiting_approval: true }),
      'Awaiting approval',
    ],
    [
      'terminated',
      executeResponse({ success: false, run_terminated: 'killed' }),
      'Run terminated',
    ],
  ])('announces a %s async result', (_name, result, label) => {
    const state = {
      ...initialRunModalState('run', ''),
      result,
    };

    const html = renderRunModal(state, recipeEntry(), caps);

    expect(html).toContain(RUN_MODAL_RESULT_ATTR);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain(label);
  });
});
