import { expect, type Locator, type Page } from '@playwright/test';

export const openBackupDisclosure = async (root: Page | Locator, name: string): Promise<void> => {
  // The component harness still owns its native tools disclosure. The
  // full client reaches those same controls through its workspace tabs.
  const view = name === 'tools' ? 'Health & checks' : name === 'schedule' ? 'Automatic backups' : 'Back up & restore';
  const tab = root.getByRole('tab', { name: view, exact: true });
  const disclosure = root.locator(`[data-backup-disclosure="${name}"]`);
  await tab.or(disclosure).first().waitFor({ state: 'attached' });
  if (await tab.count()) {
    if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    if (name === 'tools') return;
  }
  await expect(disclosure).toHaveCount(1);
  if (!await disclosure.evaluate(node => (node as HTMLDetailsElement).open)) await disclosure.locator(':scope > summary').click();
  await expect(disclosure).toHaveJSProperty('open', true);
};

export const openBackupCopyDetails = async (row: Locator): Promise<void> => {
  const details = row.locator('[data-remote-backup-details]');
  if (!await details.evaluate(node => (node as HTMLDetailsElement).open)) await details.locator(':scope > summary').click();
};
