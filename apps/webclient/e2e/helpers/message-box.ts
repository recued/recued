import { expect, type Page } from '@playwright/test';

/** On a narrow page the message box of a chat is one line until it is opened, and its tools stand behind "Chat tools"
 *  (D-433 §12). Opens it where it is folded, so that a tool can be reached at any width. */
export const openMessageBox = async (page: Page): Promise<void> => {
  const tools = page.getByRole('button', { name: 'Chat tools', exact: true });
  await expect(tools.or(page.getByRole('button', { name: 'Attach a file', exact: true }))).toBeVisible();
  if (await tools.isVisible()) await tools.click();
};
