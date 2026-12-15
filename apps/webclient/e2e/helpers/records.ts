import { expect, type Page } from '@playwright/test';

export const openRecordsManagement = async (page: Page): Promise<void> => {
  const management = page.locator('details[data-records-management]');
  await expect(management).toBeVisible();
  if (await management.getAttribute('open') === null) {
    await management.getByText('Manage records', { exact: true }).click();
  }
  await expect(management).toHaveAttribute('open', '');
};

export const recordsResultRows = (page: Page) => page.locator('.records-table tbody tr, .records-compact-row');

export const openRecordsFilters = async (page: Page): Promise<void> => {
  const filters = page.locator('details[data-records-filters]');
  await expect(filters).toBeVisible();
  if (await filters.getAttribute('open') === null) await filters.locator('summary').click();
  await expect(filters).toHaveAttribute('open', '');
};
