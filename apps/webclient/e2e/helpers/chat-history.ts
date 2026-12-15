import { expect, type Page } from '@playwright/test';

/** Desktop keeps its rail visible; phones open it as a separate pane. */
export const openChatHistory = async (page: Page): Promise<void> => {
  const history = page.locator('[data-recued-chat-route-session-list]');
  await expect(history).toBeAttached();
  if (!await history.isVisible()) {
    await page.locator('[data-recued-chat-route-history-toggle]').click();
  }
  await expect(history).toBeVisible();
};

export const chatHistoryFilterToggle = (page: Page) => page
  .locator('[data-recued-chat-route-session-list]').getByRole('button', { name: 'Filters', exact: true });

export const openChatHistoryFilters = async (page: Page): Promise<void> => {
  await openChatHistory(page);
  const toggle = chatHistoryFilterToggle(page);
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(page.getByRole('dialog', { name: 'Chat filters', exact: true })).toBeVisible();
};
