import type { Page } from '@playwright/test';

export const installedRecipeOpener = (page: Page, recipeId: string) => page.locator(
  `button[data-recued-recipes-card="${recipeId}"], [data-recued-recipes-card="${recipeId}"] [data-recued-recipes-open-button]`,
);

export const openDiscoveredRecipe = async (page: Page, name: string | RegExp) => {
  const discover = page.getByRole('tabpanel', { name: 'Discover', exact: true });
  await discover.getByRole('button', { name, exact: true }).press('Enter');
  return discover.getByRole('dialog', { name, exact: true });
};

/** What the server answers when Discover's install dialog asks, by name, for a Pack that it brings in: the Marketplace's Pack
 *  and the preview of its install. */
export const packToBringIn = (slug: string, name: string, contents: unknown[] = []) => ({
  resolved: true, will_enable: [], hidden_count: 0,
  manifest: {
    manifest_version: 2, slug, publisher: 'recued-core', name, description: '', version: 1,
    recipes: [], requires: ['install_bulk_pack'], tags: [], contents,
  },
});

/** The page's server knows this Pack. A spec with its own `__connectionsFixture` answers from `packToBringIn` itself. */
export const servePackToBringIn = (page: Page, pack: ReturnType<typeof packToBringIn>) => (
  page.addInitScript((known) => Object.assign(window, {
    __connectionsFixture: async (method: string, args: { slug?: string }) => (
      method === 'packs.install_preview' && args.slug === known.manifest.slug ? { result: known } : undefined
    ),
  }), pack)
);
