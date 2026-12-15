import { expect, type Page } from '@playwright/test';

/** Open the library or switcher when following a view link from a reader. */
export const openSavedViewList = async (page: Page): Promise<void> => {
  const list = page.locator('[data-saved-data-views] details:is([data-view-library], [data-view-switcher])');
  await expect(list).toBeVisible();
  if (!await list.evaluate(element => (element as HTMLDetailsElement).open)) {
    await list.locator('summary').first().click();
  }
  await expect(list).toHaveAttribute('open', '');
};
