/** D-182, amended 2026-12-23 — a pack's recipe, or the marketplace's version, takes the place of one the owner wrote or
 *  changed only once they say so. The server refuses such an install and names the recipes; this wrapper around the
 *  connection asks, whichever screen installs, and sends the same install again with the answer. The dialog is the one the
 *  warning about AI automations opens (`d-410-slice-4c-record-starts-warning.test.ts`); the app's own connection carries the
 *  wrapper (`webclient-bootstrap.test.ts`). */
import { RpcError, type AiAutomationRecordStartsWarning, type ReplacedOwnRecipe } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { withOwnRecipeQuestion } from '../shell/replace-own-recipes.js';

const RISK: ReplacedOwnRecipe = { recipe_id: 'deal-risk', name: 'Deal risk', pack_name: 'HubSpot' };
const NOTES: ReplacedOwnRecipe = { recipe_id: 'call-notes', name: 'Call notes', pack_name: 'HubSpot' };
const TASKS: ReplacedOwnRecipe = { recipe_id: 'task-list', name: 'Task list', pack_name: 'Work basics' };
const refused = (...own_recipes: ReplacedOwnRecipe[]) => ({
  result: { ok: false, installed: [], rolled_back: [], failure: { code: 'permission_denied', message: 'no', own_recipes } },
});
const INSTALLED = { result: { ok: true, installed: [], rolled_back: [] } };

/** The connection: each call recorded, answered in turn. The owner: each question recorded, answered in turn: with the word
 *  to go on, the other one (`other`) or Cancel. */
const harness = (answers: unknown[], replies: Array<boolean | 'other'> = [], page = true) => {
  const calls: unknown[][] = [];
  const asked: Array<[AiAutomationRecordStartsWarning, ...string[]]> = [];
  const conn = withOwnRecipeQuestion({
    call: vi.fn(async (...call: unknown[]): Promise<unknown> => { calls.push(call); return answers.shift(); }), other: 'kept',
  }, () => (page ? {} as Document : undefined), async (_doc, question, _revoke, go, other) => {
    asked.push([question, go!, ...(other ? [other.words] : [])]);
    const reply = replies.shift()!;
    if (reply === 'other') other!.chosen();
    return reply !== false;
  });
  return { conn, calls, asked };
};

describe('withOwnRecipeQuestion', () => {
  it.each(['packs.install', 'packs.installBySlug'])('%s: asks, and on Replace sends the same install with the answer', async (method) => {
    const h = harness([refused(RISK), INSTALLED], [true]);
    expect(await h.conn.call(method, { slug: 'hubspot', granted_permissions: ['p'] }, { timeout_ms: 5 })).toBe(INSTALLED);
    expect(h.calls).toEqual([
      [method, { slug: 'hubspot', granted_permissions: ['p'] }, { timeout_ms: 5 }],
      [method, { slug: 'hubspot', granted_permissions: ['p'], replace_own_recipes: ['deal-risk'] }, { timeout_ms: 5 }],
    ]);
    expect(h.asked).toEqual([[{
      title: 'Replace your recipe “Deal risk”?',
      intro: 'HubSpot has a recipe with the same ID. It will run in place of yours, also where you scheduled or automated it.',
      blocks: [],
      ask_first_note: 'Recued keeps yours, and puts it back if you remove the pack. To use both, cancel and first save a copy of yours under another ID in the Kitchen.',
    }, 'Replace']]);
  });

  it('Cancel installs nothing, and ends the call as the owner\'s own', async () => {
    const h = harness([refused(RISK)], [false]);
    const ended = await h.conn.call('packs.installBySlug', { slug: 'hubspot' }).catch((error: unknown) => error);
    expect(ended).toBeInstanceOf(RpcError);
    expect((ended as RpcError).code).toBe('aborted');
    expect(h.calls).toHaveLength(1);
  });

  it('several are listed under the pack that has each', async () => {
    const h = harness([refused(RISK, TASKS, NOTES), INSTALLED], [true]);
    await h.conn.call('packs.installBySlug', { slug: 'hubspot' });
    expect(h.asked[0]![0]).toEqual({
      title: 'Replace 3 of your recipes?',
      intro: 'This install has recipes with the same IDs. They will run in place of yours, also where you scheduled or automated them.',
      blocks: [
        { key: '0', head: 'HubSpot', lines: [{ key: 'deal-risk', text: 'Deal risk' }, { key: 'call-notes', text: 'Call notes' }] },
        { key: '1', head: 'Work basics', lines: [{ key: 'task-list', text: 'Task list' }] },
      ],
      ask_first_note: 'Recued keeps yours, and puts them back if you remove the pack. To use both, cancel and first save copies of yours under other IDs in the Kitchen.',
    });
    expect(h.calls[1]![1]).toEqual({ slug: 'hubspot', replace_own_recipes: ['deal-risk', 'task-list', 'call-notes'] });
  });

  it('asks again for one saved while the question was open, and keeps the first answer', async () => {
    const h = harness([refused(RISK), refused(NOTES), INSTALLED], [true, true]);
    expect(await h.conn.call('packs.installBySlug', { slug: 'hubspot' })).toBe(INSTALLED);
    expect(h.asked.map(([{ title }]) => title)).toEqual(['Replace your recipe “Deal risk”?', 'Replace your recipe “Call notes”?']);
    expect(h.calls[2]![1]).toEqual({ slug: 'hubspot', replace_own_recipes: ['deal-risk', 'call-notes'] });
  });

  it('asks nothing of any other answer, and nothing when there is no page to ask on', async () => {
    const missing = { result: { ok: false, installed: [], failure: { code: 'validator_rejected', message: 'no', missing_packs: ['a.b'] } } };
    for (const answer of [INSTALLED, missing, undefined, null, { result: null }]) {
      const h = harness([answer]);
      expect(await h.conn.call('packs.install', {})).toBe(answer);
      expect(h.calls).toEqual([['packs.install', {}]]);
      expect(h.asked).toEqual([]);
    }
    const other = harness([refused(RISK)]);
    expect(await other.conn.call('packs.uninstall', { pack_slug: 'hubspot' })).toEqual(refused(RISK));
    const pageless = harness([refused(RISK)], [], false);
    expect(await pageless.conn.call('packs.install', {})).toEqual(refused(RISK));
    expect([...other.asked, ...pageless.asked]).toEqual([]);
    // The rest of the connection is kept as it was.
    expect((other.conn as unknown as { other: string }).other).toBe('kept');
  });
});

describe('withOwnRecipeQuestion — a recipe updated in Discover', () => {
  const OWN = { result: { ok: false, failure: {
    code: 'own_recipe', message: 'no', own_recipe: { name: 'Deal risk', copy_name: 'My version of Deal risk' },
  } } };
  const UPDATED = { result: { ok: true, recipe_id: 'deal-risk', version: 4 } };

  it.each([['Keep both', true, 'copy'], ['Replace', 'other', 'replace']] as const)(
    '%s: the same update goes again with that answer', async (_words, reply, own_recipe) => {
      const h = harness([OWN, UPDATED], [reply]);
      expect(await h.conn.call('recipe.installBySlug', { slug: 'deal-risk' }, { timeout_ms: 5 })).toBe(UPDATED);
      expect(h.calls).toEqual([
        ['recipe.installBySlug', { slug: 'deal-risk' }, { timeout_ms: 5 }],
        ['recipe.installBySlug', { slug: 'deal-risk', own_recipe }, { timeout_ms: 5 }],
      ]);
      expect(h.asked).toEqual([[{
        title: 'Replace your version of “Deal risk”?',
        intro: 'The marketplace\'s version will run in place of yours, also where you scheduled or automated it.',
        blocks: [],
        ask_first_note: 'Keep both saves yours as a separate recipe, “My version of Deal risk”, without your schedules, automations and settings. '
          + 'Replace doesn\'t keep yours.',
      }, 'Keep both', 'Replace']]);
    });

  it('Cancel changes nothing, and ends the call as the owner\'s own', async () => {
    const h = harness([OWN], [false]);
    await expect(h.conn.call('recipe.installBySlug', { slug: 'deal-risk' })).rejects.toMatchObject({ code: 'aborted' });
    expect(h.calls).toHaveLength(1);
  });

  it('asks nothing of any other answer, and nothing when there is no page to ask on', async () => {
    const gone = { result: { ok: false, failure: { code: 'not_found', message: 'no' } } };
    for (const answer of [UPDATED, gone, undefined]) {
      const h = harness([answer]);
      expect(await h.conn.call('recipe.installBySlug', { slug: 'deal-risk' })).toBe(answer);
      expect([h.calls.length, h.asked.length]).toEqual([1, 0]);
    }
    const pageless = harness([OWN], [], false);
    expect(await pageless.conn.call('recipe.installBySlug', { slug: 'deal-risk' })).toBe(OWN);
  });
});
