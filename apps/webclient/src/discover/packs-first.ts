/** D-182, amended 2026-12-23 — Discover's dialog brings in the packs a recipe needs, then the recipe
 *  (`recipe-install-dialog.ts`). What the recipe's install asks the owner comes before the first pack: Cancel used to
 *  leave the packs installed.
 *
 *  This is the server's connection for one such install. It goes inside the questions the app's own connection asks
 *  (`withRecordStartsWarning`, `withOwnRecipeQuestion`): they send the recipe once the owner has answered, and the packs
 *  go in here, ahead of it. */
import { RpcError, type RecipeInstallFailure } from '@recued/contracts';

import { serverLacksMethod } from '../shell/rpc-error-copy.js';

/** `bringInPacks` answers false when one did not go in, or the owner cancelled it: the recipe is not sent, and its call
 *  ends as cancelled (`aborted`). */
export const withPacksFirst = <C extends { readonly call: unknown }>(conn: C, bringInPacks: () => Promise<boolean>): C => {
  const call = conn.call as (method: string, ...rest: unknown[]) => Promise<unknown>;
  let packsAreIn = false;
  /** What the server would refuse the recipe with. One without the check says it once the packs are in, as before. */
  const refusalOf = async (slug: string): Promise<RecipeInstallFailure | undefined> => {
    try {
      return (await call('recipe.install_preview', { slug }) as { failure?: RecipeInstallFailure }).failure;
    } catch (cause) {
      if (serverLacksMethod(cause)) return undefined;
      throw cause;
    }
  };
  const routed = async (method: string, ...rest: unknown[]): Promise<unknown> => {
    if (method !== 'recipe.installBySlug') return call(method, ...rest);
    const { slug, own_recipe } = rest[0] as { slug: string; own_recipe?: 'copy' | 'replace' };
    if (!packsAreIn && own_recipe === undefined) {
      const failure = await refusalOf(slug);
      // Its new version comes with an installed pack, whose update may need these: they go in, and Discover opens that pack.
      if (failure !== undefined && failure.code !== 'bundle_pack_required') return { result: { ok: false, failure } };
    }
    packsAreIn ||= await bringInPacks();
    if (!packsAreIn) throw new RpcError('aborted', 'A pack this recipe needs did not go in.', undefined, method);
    return call(method, ...rest);
  };
  return { ...conn, call: routed as C['call'] };
};
