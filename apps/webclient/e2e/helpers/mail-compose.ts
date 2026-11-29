import type { Locator, Page } from '@playwright/test';

export const openMailOptions = async (composer: Locator): Promise<void> => {
  const options = composer.locator('[data-mail-compose-more]');
  if (await options.getAttribute('open') === null) {
    await options.getByText('Mail options', { exact: true }).click();
  }
};

export const openMailAi = async (composer: Locator): Promise<void> => {
  const assist = composer.locator('[data-mail-compose-ai]');
  if (await assist.getAttribute('open') === null) {
    await assist.getByText('AI assist', { exact: true }).click();
  }
};

export const openMailActions = async (page: Page): Promise<void> => {
  const more = page.getByRole('article', { name: 'Email message', exact: true }).getByRole('button', { name: 'More', exact: true });
  if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
};
