import { clickActionGlyph } from './helpers/action-glyph.js';
import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/** Notification browser journeys against the deterministic full-app harness. */
const NOTIFY_TOAST = 'data-recued-notify-toast';
const NOTIFY_TOAST_DISMISS = 'data-recued-notify-toast-dismiss';

installFullAppHooks();

test('a mailbox sync alert opens its account and the watch can be stopped there', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 730 });
  await page.evaluate(() => {
    const fixture = window as Window & {
      __connectionsFixture?: (method: string, args: unknown) => Promise<unknown>;
    };
    const previous = fixture.__connectionsFixture;
    const watch = { incarnation: 'work-account-fixture', enabled: false };
    fixture.__connectionsFixture = async (method, args) => {
      if (method === 'collection.mail.list') return { result: { instances: [
        { platform: 'mail', slug: 'work', adapter_type: 'gmail', auth_state: 'healthy', last_synced_at: 1_700_000_000_000,
          account_email: 'work@example.test', send_capable: false, sync_watch: { ...watch },
          sync_status: { access_verified: true, initial_sync_complete: true } },
        { platform: 'mail', slug: 'personal', adapter_type: 'imap', auth_state: 'healthy', last_synced_at: 1_700_000_000_000,
          account_email: 'personal@example.test', send_capable: true },
      ] } };
      if (method === 'collection.mail.sync_watch.set') {
        const input = args as { slug: string; incarnation: string; enabled: boolean };
        if (input.slug !== 'work' || input.incarnation !== watch.incarnation)
          return { error: { code: 'resource_changed', message: 'Mailbox changed.' } };
        watch.enabled = input.enabled;
        return { result: { ...watch } };
      }
      return previous?.(method, args);
    };
  });
  await page.evaluate(() => window.__app.setHash('#connections/mail/work'));
  const enable = page.getByRole('button', { name: 'Watch sync', exact: true });
  const disable = page.getByRole('button', { name: 'Stop watching sync', exact: true });
  await enable.click();
  await expect(disable).toBeVisible();
  await page.evaluate(() => window.__app.setHash('#connections/mail/personal'));
  await expect(page.locator('[data-accounts-detail-heading]')).toContainText('personal');
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
    kind: 'notification.notify', activity_id: 'mailbox-sync:watch-fixture',
    title: 'Mailbox sign-in needs attention', text: 'work could not sign in.',
    link_url: '#connections/mail/work', cursor: 1,
  } }));
  const alert = page.locator(`[${NOTIFY_TOAST}]`).filter({ hasText: 'Mailbox sign-in needs attention' });
  await alert.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/mail\/work$/);
  await expect(page.locator('[data-accounts-detail-heading]')).toContainText('work');
  await expect(page.getByRole('button', { name: 'Re-sync', exact: true })).toBeVisible();
  await disable.click();
  await expect(enable).toBeVisible();
});

test('D-325 reminder buttons survive the toast timer, answer independently, and dismissal records no answer', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 653 });
  await page.clock.install();
  for (let index = 1; index <= 2; index++) await page.evaluate(i => window.__app.fireMessage({
    type: 'server_event', event: { kind: 'notification.ask', reminder: true, ask_id: `reminder-demo-${i}`,
      title: `Renew document ${i}`, text: 'Due in one month.', link_url: '#today', cursor: i,
      options: [{ id: 'done', label: 'Done' }, { id: 'later', label: 'Later' },
        { id: 'not_needed', label: 'Not needed' }, { id: 'stop', label: 'Stop reminding' }] },
  }), index);
  await page.clock.fastForward(7000);
  await page.clock.resume();
  const cards = page.locator(`[${NOTIFY_TOAST}]`);
  await expect(cards).toHaveCount(2);
  await expect(cards.first().getByRole('link', { name: 'Open' })).toHaveAttribute('href', '#today');
  const answer = cards.first().getByRole('button', { name: 'Done', exact: true });
  expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await answer.focus();
  await page.keyboard.press('Enter');
  await expect(cards).toHaveCount(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('notification.submitAnswer'))).toBe(1);
  await cards.first().locator(`[${NOTIFY_TOAST_DISMISS}]`).click();
  await expect(cards).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('notification.submitAnswer'))).toBe(1);
});

test('D-325 Settings names the selected connection and retains keyboard focus after saving', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?notifications=ready&reminder_settings=named#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const choice = page.getByRole('combobox', { name: 'Telegram connection' });
  await expect(choice).toBeVisible();
  await expect(choice.getByRole('option', { name: 'My phone (private)' })).toHaveCount(1);
  await expect(choice.getByRole('option', { name: 'Family chat (household)' })).toHaveCount(1);
  await expect(choice).toHaveValue('');
  await choice.focus();
  await choice.selectOption('private:100');
  await expect(choice).toBeEnabled();
  await expect(choice).toHaveValue('private:100');
  await expect(choice).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('notifications.set_channel'))).toBe(1);
});

test('notification phrase glyph saves once and keeps its settled value', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?notifications=ready#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const input = page.locator('[data-recued-notifications-phrase-input]');
  const save = page.locator('[data-recued-notifications-phrase-save]');
  await input.fill('harbor moon');
  await page.evaluate(() => window.__app.holdRpcResponses?.('notifications.set_verification_phrase'));
  const before = await page.evaluate(() => window.__app.rpcCallCount('notifications.set_verification_phrase'));
  await clickActionGlyph(page, save);
  await expect(save).toHaveText('Saving…');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await clickActionGlyph(page, save);
  expect(await page.evaluate(() => window.__app.rpcCallCount('notifications.set_verification_phrase'))).toBe(before + 1);
  await page.evaluate(() => window.__app.releaseRpcResponses?.('notifications.set_verification_phrase'));
  await expect(save).toHaveText('Save');
  await expect(input).toHaveValue('harbor moon');
});

test('D-338 an Agenda\'s birthday names open their contacts from the toast', async ({ page }) => {
  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'notification.notify',
      title: 'Agenda · Thu 5 Nov',
      text: 'Birthdays: Ilsa Varga and Sam Park\n09:00 Dentist',
      link_url: '#today',
      mentions: [{ text: 'Ilsa Varga', ref: { collection: 'contact', id: 'contact-ilsa' } },
        { text: 'Sam Park', ref: { collection: 'contact', id: 'contact-sam' } }],
      cursor: 1,
    },
  }));
  const toast = page.locator(`[${NOTIFY_TOAST}="toast-1"]`);
  await expect(toast).toContainText('Birthdays: Ilsa Varga and Sam Park');
  const names = toast.locator('a[data-recued-mention="contact"]');
  await expect(names).toHaveCount(2);
  expect(await names.evaluateAll(anchors => anchors.map(anchor => [anchor.textContent, anchor.getAttribute('href')])))
    .toEqual([['Ilsa Varga', '#data/contact/contact-ilsa'], ['Sam Park', '#data/contact/contact-sam']]);
  await names.first().click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#data/contact/contact-ilsa');
});

test('notification dismiss actions stay full-sized and contained', async ({ page }) => {
  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'notification.notify',
      title: 'Background_workspace_synchronization_that_must_wrap_on_a_phone',
      text: 'Finished synchronizing the connected workspace.',
      cursor: 1,
    },
  }));

  const toast = page.locator(`[${NOTIFY_TOAST}="toast-1"]`);
  const dismiss = page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-1"]`);
  await expect(toast).toBeVisible();
  const desktopTarget = await dismiss.boundingBox();
  expect(desktopTarget?.width).toBeGreaterThanOrEqual(36);
  expect(desktopTarget?.height).toBeGreaterThanOrEqual(36);

  await page.setViewportSize({ width: 280, height: 653 });
  const mobileGeometry = await toast.evaluate((card) => {
    const toastRect = card.getBoundingClientRect();
    const button = card.querySelector<HTMLButtonElement>('button');
    const buttonRect = button?.getBoundingClientRect();
    return {
      toastLeft: toastRect.left,
      toastRight: toastRect.right,
      buttonWidth: buttonRect?.width ?? 0,
      buttonHeight: buttonRect?.height ?? 0,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });
  expect(mobileGeometry.toastLeft).toBeGreaterThanOrEqual(-0.5);
  expect(mobileGeometry.toastRight).toBeLessThanOrEqual(
    mobileGeometry.viewportWidth + 0.5,
  );
  expect(await toast.evaluate((card) => card.scrollWidth))
    .toBeLessThanOrEqual(await toast.evaluate((card) => card.clientWidth));
  expect(mobileGeometry.buttonWidth).toBeGreaterThanOrEqual(44);
  expect(mobileGeometry.buttonHeight).toBeGreaterThanOrEqual(44);
  expect(mobileGeometry.documentWidth).toBeLessThanOrEqual(
    mobileGeometry.viewportWidth,
  );

  await dismiss.focus();
  await expect(dismiss).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toast).toHaveCount(0);
});

test('a new notification preserves the focused existing toast action', async ({ page }) => {
  const notify = (text: string, cursor: number) => page.evaluate(
    ({ text: body, cursor: eventCursor }) => window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'notification.notify',
        title: 'Background work',
        text: body,
        cursor: eventCursor,
      },
    }),
    { text, cursor },
  );

  await notify('First finished', 1);
  const firstDismiss = page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-1"]`);
  await firstDismiss.focus();
  await expect(firstDismiss).toBeFocused();

  await notify('Second finished', 2);

  await expect(page.locator(`[${NOTIFY_TOAST}]`)).toHaveCount(2);
  await expect(firstDismiss).toHaveAccessibleName(
    'Dismiss notification: Background work — First finished',
  );
  await expect(page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-2"]`))
    .toHaveAccessibleName(
      'Dismiss notification: Background work — Second finished',
    );
  await expect(firstDismiss).toBeFocused();
});

test('dismissing a notification advances focus through the toast stack', async ({ page }) => {
  for (let cursor = 1; cursor <= 2; cursor += 1) {
    await page.evaluate((eventCursor) => window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'notification.notify',
        title: 'Background work',
        text: `Finished item ${eventCursor}`,
        cursor: eventCursor,
      },
    }), cursor);
  }

  const newest = page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-2"]`);
  const successor = page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-1"]`);
  await newest.focus();
  await page.keyboard.press('Enter');

  await expect(page.locator(`[${NOTIFY_TOAST}="toast-2"]`)).toHaveCount(0);
  await expect(successor).toBeVisible();
  await expect(successor).toBeFocused();
});

test('a focused notification does not auto-dismiss its action', async ({ page }) => {
  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'notification.notify',
      title: 'Background work',
      text: 'Focused notice',
      cursor: 1,
    },
  }));
  const dismiss = page.locator(`[${NOTIFY_TOAST_DISMISS}="toast-1"]`);
  await dismiss.focus();

  await page.waitForTimeout(6_250);

  await expect(page.locator(`[${NOTIFY_TOAST}="toast-1"]`)).toBeVisible();
  await expect(dismiss).toBeFocused();
});

test('a notification burst preserves the focused toast within its cap', async ({ page }) => {
  for (let cursor = 1; cursor <= 4; cursor += 1) {
    await page.evaluate((eventCursor) => window.__app.fireMessage({
      type: 'server_event',
      event: {
        kind: 'notification.notify',
        title: 'Burst',
        text: `Notice ${eventCursor}`,
        cursor: eventCursor,
      },
    }), cursor);
  }
  const oldestDismiss = page.locator(
    `[${NOTIFY_TOAST_DISMISS}="toast-1"]`,
  );
  await oldestDismiss.focus();

  await page.evaluate(() => window.__app.fireMessage({
    type: 'server_event',
    event: {
      kind: 'notification.notify',
      title: 'Burst',
      text: 'Notice 5',
      cursor: 5,
    },
  }));

  await expect(page.locator(`[${NOTIFY_TOAST}]`)).toHaveCount(4);
  await expect(page.locator(`[${NOTIFY_TOAST}="toast-2"]`)).toHaveCount(0);
  await expect(oldestDismiss).toBeFocused();
});
