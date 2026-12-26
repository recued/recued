import { expect, type Locator, type Page } from '@playwright/test';
import { SECRET_MASK } from '../../src/shell/secret-on-screen.js';

/** A one-recipient link paints its server's address and a mask until Show
 *  (`../../src/shell/secret-on-screen.ts`), so the token is not on screen by default. */
export const MASKED_LINK = new RegExp(`^https?://[^/]+/${SECRET_MASK}$`);

/** Checks the link is masked, presses its Show button (`show` finds it by its "Show …" name) and
 *  waits for the whole link. The button then names the opposite action, so `show` finds nothing. */
export const showSecretLink = async (field: Locator, show: Locator): Promise<string> => {
  await expect(field).toHaveValue(MASKED_LINK);
  await show.click();
  await expect(field).not.toHaveValue(new RegExp(SECRET_MASK));
  await expect(show).toHaveCount(0);
  return field.inputValue();
};

/** Selects the hidden link and presses Cmd/Ctrl-C, then pastes with Cmd/Ctrl-V into a scratch box:
 *  both go through the browser's own clipboard, so this returns what a person pasting the link would
 *  send. The box goes into the field's open dialog, if any, since a modal dialog makes the rest of
 *  the page inert. ⚠ WebKit on macOS copies to the system clipboard: a run on your own Mac replaces
 *  what you had copied with a fixture link. */
export const pasteAfterKeyboardCopy = async (page: Page, field: Locator): Promise<string> => {
  await expect(field).toHaveValue(MASKED_LINK);
  await field.selectText();
  await page.keyboard.press('ControlOrMeta+C');
  await field.evaluate((node) => {
    const box = node.ownerDocument.createElement('textarea');
    box.setAttribute('data-e2e-paste-scratch', '');
    box.setAttribute('aria-label', 'Paste scratch');
    (node.closest('dialog[open]') ?? node.ownerDocument.body).append(box);
  });
  const scratch = page.locator('[data-e2e-paste-scratch]');
  await scratch.focus();
  await page.keyboard.press('ControlOrMeta+V');
  const pasted = await scratch.inputValue();
  await scratch.evaluate((node) => node.remove());
  return pasted;
};
