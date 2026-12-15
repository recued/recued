import type { Page } from '@playwright/test';

export const installedRecipeOpener = (page: Page, recipeId: string) => page.locator(
  `button[data-recued-recipes-card="${recipeId}"], [data-recued-recipes-card="${recipeId}"] [data-recued-recipes-open-button]`,
);

export const openDiscoveredRecipe = async (page: Page, name: string | RegExp) => {
  const discover = page.getByRole('tabpanel', { name: 'Discover', exact: true });
  await discover.getByRole('button', { name, exact: true }).press('Enter');
  return discover.getByRole('dialog', { name, exact: true });
};
