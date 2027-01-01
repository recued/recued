/** D-443 (2026-12-31) — a new key is shown once, and a line says so: on the run's page, and on a call's result in a conversation.
 *  Every value is made up. */
import { HIDDEN_NOTE_REFUSAL, HIDDEN_SECRET_VALUE, type ServerExecuteResponse } from '@recued/contracts';
import { describe, expect, it } from 'vitest';
import { readToolResult } from '../chat/tool-rows.js';
import { createResultActionRegistry, renderRecipeResultPanel } from '../recipes/recipe-result-panel.js';
import { holdsSecret, SECRET_IN_RESULT_LINE } from '../recipes/secret-in-result.js';

const KEY = { render: [{ type: 'json', data: { id: 'key_7', name: 'Shop', token: 'made-up-key' } }] };
const PLAIN = { render: [{ type: 'json', data: { id: 'deal_1', name: 'Shop' } }] };

describe('a password or a key in a result', () => {
  it('is found wherever it stands, and once more for the same result without reading it again', () => {
    let read = 0;
    const watched = { rows: [{ id: 1 }, Object.defineProperty({ id: 2 }, 'signing_secret', { enumerable: true, get: () => { read += 1; return 'made-up'; } })] };
    expect([KEY, watched, 'postgres://mia:made-up@db.example.org/shop'].map(holdsSecret)).toEqual([true, true, false]);
    const once = read;
    expect(holdsSecret(watched)).toBe(true);
    expect(read).toBe(once);
  });

  it('⛔ is not where a list goes on, nor a note that is already there, nor nothing', () => {
    for (const result of [PLAIN, { nextPageToken: 'abc', items: [{ id: 1 }] }, { syncToken: 'abc' }, { token: HIDDEN_SECRET_VALUE }, { token: '' }, null, undefined, 7, [], 'Done']) {
      expect(holdsSecret(result)).toBe(false);
    }
  });
});

describe('the run\'s page', () => {
  const page = (output: ServerExecuteResponse['output']): string => renderRecipeResultPanel({ route_recipe_id: 'r', source_recipe_id: 'r', render_recipe_id: 'r',
    origin: 'result-action', result: { recipe_id: 'r', recipe_hash: 'h', run_id: 'run-7', success: true, output, steps: [], errors: [], duration_ms: 7 } } as never,
  [], createResultActionRegistry([], new Map(), false, new Set(), new Map(), new Set()), new Map());

  it('says that it will not be shown again, only where there is one', () => {
    expect(page(KEY as never)).toContain(SECRET_IN_RESULT_LINE);
    expect(page(PLAIN as never)).not.toContain(SECRET_IN_RESULT_LINE);
  });
});

describe('a call\'s result in a conversation', () => {
  const row = (result: unknown): string => `Create a key: ${JSON.stringify({ ok: true, result })}`;
  it('says that it holds one, for the line above it; after a day the row has the note, and the line says so', () => {
    expect(readToolResult(row({ id: 'key_7', token: 'made-up-key' })).secret).toBe('shown');
    expect(readToolResult(row({ id: 'key_7', keys: [{ token: HIDDEN_SECRET_VALUE }] })).secret).toBe('hidden');
    expect(readToolResult(row({ said: `key is ${HIDDEN_SECRET_VALUE}` })).secret).toBe('hidden');
  });

  it('⛔ says nothing where a list goes on, of a call that was refused for the note, nor of words that are no result', () => {
    const nothing = [{ nextPageToken: HIDDEN_SECRET_VALUE, items: [{ id: 1 }] }, { id: 'key_7' }, { message: HIDDEN_NOTE_REFUSAL }];
    for (const result of nothing) expect(readToolResult(row(result))).not.toHaveProperty('secret');
    expect(readToolResult('no json')).not.toHaveProperty('secret');
  });
});
