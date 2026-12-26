/** D-182, amended 2026-12-23 — Discover brings in the packs a recipe needs, then the recipe. What the recipe's install asks
 *  the owner comes before the first pack: Cancel used to leave the packs installed.
 *
 *  Run inside the two questions as the app composes them, so the order is the owner's. That the app does compose them so is
 *  `webclient-bootstrap.test.ts`; which packs go in, and when the recipe goes after them, `discover-deps-dialog.test.ts`. */
import { RpcError, type AiAutomationRecordStartsPreview } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { withRecordStartsWarning, type openRecordStartsWarning } from '../automation/record-starts-warning.js';
import { withPacksFirst } from '../discover/packs-first.js';
import { withOwnRecipeQuestion } from '../shell/replace-own-recipes.js';

const OWN = { code: 'own_recipe', message: 'no', own_recipe: { name: 'Deal risk', copy_name: 'My version of Deal risk' } };
const DONE = { result: { ok: true, recipe_id: 'deal-risk', version: 4 } };
const refused = (failure: object) => ({ result: { ok: false, failure } });
/** An AI automation's records would start the recipe. */
const STARTS: AiAutomationRecordStartsPreview = { automations: [{
  name: 'Lead replies', kinds: ['task'], deeper: false,
  recipes: [{ trigger_id: 't', name: 'Deal risk', kinds: ['task'], gained: 'starts', preapprovals: [] }],
}] };

/** One install from the dialog: everything that happened, in order. `server` answers a call by its name, an Error by
 *  throwing it, a list one after another; the owner's `replies` go to the questions in turn. */
const install = async (server: Record<string, unknown>, replies: Array<boolean | 'other'> = [], packsGoIn = true) => {
  const happened: string[] = [];
  const answers: Record<string, unknown> = {
    'ai_automation.record_starts.preview': { automations: [] }, 'recipe.install_preview': {}, 'recipe.installBySlug': DONE, ...server,
  };
  const conn = {
    call: async (method: string, args: Record<string, unknown>): Promise<unknown> => {
      happened.push(method === 'recipe.installBySlug' ? `install ${JSON.stringify(args)}` : method.replace(/^.*\./u, ''));
      const next = answers[method];
      const answer: unknown = Array.isArray(next) ? next.shift() : next;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const open: typeof openRecordStartsWarning = async (_doc, { title }, _revoke, _go, other) => {
    happened.push(title);
    const reply = replies.shift()!;
    if (reply === 'other') other!.chosen();
    return reply !== false;
  };
  const page = () => ({}) as Document;
  const asking = withRecordStartsWarning(withOwnRecipeQuestion(withPacksFirst(conn, async () => {
    happened.push('packs');
    return packsGoIn;
  }), page, open), page, open);
  const answer = await asking.call('recipe.installBySlug', { slug: 'deal-risk' }).catch((error: unknown) => error);
  return { answer, happened: happened.filter((what) => what !== 'preview') };
};

const ASKED = 'Replace your version of “Deal risk”?';

describe('withPacksFirst — a recipe from Discover with the packs it needs', () => {
  it('nothing to ask: the packs go in, then the recipe', async () => {
    const { answer, happened } = await install({});
    expect(answer).toBe(DONE);
    expect(happened).toEqual(['install_preview', 'packs', 'install {"slug":"deal-risk"}']);
  });

  it.each([['Keep both', true, 'copy'], ['Replace', 'other', 'replace']] as const)(
    "the recipe is the owner's own: they are asked before the packs, and %s goes with the recipe after them", async (_words, reply, own_recipe) => {
      const { answer, happened } = await install({ 'recipe.install_preview': { failure: OWN } }, [reply]);
      expect(answer).toBe(DONE);
      expect(happened).toEqual(['install_preview', ASKED, 'packs', `install {"slug":"deal-risk","own_recipe":"${own_recipe}"}`]);
    });

  it('Cancel leaves the packs out too', async () => {
    const { answer, happened } = await install({ 'recipe.install_preview': { failure: OWN } }, [false]);
    expect(answer).toMatchObject({ code: 'aborted' });
    expect(happened).toEqual(['install_preview', ASKED]);
  });

  it("so does Cancel at the warning about an AI automation's records", async () => {
    const { answer, happened } = await install({ 'ai_automation.record_starts.preview': STARTS }, [false]);
    expect(answer).toMatchObject({ code: 'aborted' });
    expect(happened).toEqual(['This lets an AI automation start your recipes']);
  });

  it('a recipe that cannot go in says why, and brings nothing in', async () => {
    const newer = { code: 'version_mismatch', message: 'Deal risk needs Recued 99.1.1 or newer.' };
    const { answer, happened } = await install({ 'recipe.install_preview': { failure: newer } });
    expect(answer).toEqual(refused(newer));
    expect(happened).toEqual(['install_preview']);
  });

  it('one whose new version comes with an installed pack brings in what that pack needs, as before', async () => {
    const inAPack = { code: 'bundle_pack_required', message: 'no', pack_slug: 'hubspot' };
    const { answer, happened } = await install({ 'recipe.install_preview': { failure: inAPack }, 'recipe.installBySlug': refused(inAPack) });
    expect(answer).toEqual(refused(inAPack));
    expect(happened).toEqual(['install_preview', 'packs', 'install {"slug":"deal-risk"}']);
  });

  it('a pack that did not go in: the recipe is not sent', async () => {
    const { answer, happened } = await install({}, [], false);
    expect(answer).toMatchObject({ code: 'aborted' });
    expect(happened).toEqual(['install_preview', 'packs']);
  });

  it('a check that failed brings nothing in, and says so', async () => {
    const { answer, happened } = await install({ 'recipe.install_preview': new RpcError('timeout', 'No answer.') });
    expect(answer).toMatchObject({ code: 'timeout' });
    expect(happened).toEqual(['install_preview']);
  });

  // Saved while the packs went in, or a server from before the check: the recipe's install still refuses, and they are asked.
  it.each([
    ['their own appeared meanwhile', {}],
    ['the server is older than the check', new RpcError('unknown_method', 'unknown method: recipe.install_preview')],
  ])('asks after the packs when %s, and brings them in once', async (_when, preview) => {
    const { answer, happened } = await install({ 'recipe.install_preview': preview, 'recipe.installBySlug': [refused(OWN), DONE] }, [true]);
    expect(answer).toBe(DONE);
    expect(happened).toEqual(['install_preview', 'packs', 'install {"slug":"deal-risk"}', ASKED, 'install {"slug":"deal-risk","own_recipe":"copy"}']);
  });
});
