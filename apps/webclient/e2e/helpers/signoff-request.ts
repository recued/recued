import { expect, type Locator, type Page } from '@playwright/test';

export const selectSignoffView = async (page: Page, name: 'Quote requests' | 'Completion requests'): Promise<void> => {
  const tab = page.getByRole('tab', { name, exact: true });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
};

export const openSignoffRequestDetails = async (card: Locator): Promise<void> => {
  const details = card.locator('[data-signoff-disclosure="actions"], [data-completion-disclosure="terms"]');
  await expect(details).toHaveCount(1);
  if (!await details.evaluate(node => (node as HTMLDetailsElement).open)) {
    await details.locator('summary').first().click();
  }
};
