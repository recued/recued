/** D-324 — reminders on the composed server.
 *
 *  "Remind me" sets a reminder record — no task, nothing asked — and the minute
 *  service rings it once through the server's own channels: in-app on the event
 *  bus, as `core.notification.send` delivers. A run that started on its own may
 *  set one (`read`, as a notification is) but asks before it cancels one.
 *
 *  ⚠ Driven through `handleExecute` on the composed execution context, with the
 *  shipped recipe files, so the op's lowering, its admission and its dispatcher
 *  are the server's own — not a harness's. The minute service is driven by its
 *  tick (the boot wiring is pinned in `serve-start-post-listener-runtime`). */

import { describe, expect, it } from 'vitest';
import type { ExecutionSource } from '@recued/contracts';

import { wireReminderDelivery } from '../composition/bin/wire-reminders.js';
import { handleExecute } from '../execute-handler.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

const MINUTE = 60_000;
const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' };
/** The owner's own run from the app: a write runs as they asked (in their chat it asks by its
 *  approval first, D-177 §N.15.6–7). */
const FROM_THE_APP: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'client-1' };
/** As the auto-run scheduler starts a recipe: unattended, so a write asks. */
const ON_ITS_OWN = (source_recipe: string): ExecutionSource =>
  ({ channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe });

/** ⚠ Installed as an owner installs them (the helper's `recipes` are switched on
 *  for their triggers, and these have none: they run when asked). */
const run = (
  live: Awaited<ReturnType<typeof bootMailFactsServer>>,
  recipe_id: string,
  config: Record<string, unknown>,
  execution_source: ExecutionSource = CHAT,
) => handleExecute(live.execution.executeDeps, {
  recipe_id, config, trigger_source: 'manual', execution_source,
} as never);

const summaryOf = (result: { output: { render: Array<{ data?: unknown }> } }): Record<string, unknown> =>
  Object.fromEntries(
    ((result.output.render[0]?.data as { fields?: Array<{ label: string; value: unknown }> })?.fields ?? [])
      .map((field) => [field.label, field.value]),
  );

describe('D-324 — a reminder set in chat rings once, and is not a task', () => {
  it('sets it without asking, words its time, and writes no task', async () => {
    const live = await bootMailFactsServer([], { installed: [foundationRecipe('remind-me-of')] });
    try {
      const at = new Date(Date.now() + 2 * MINUTE);
      const set = await run(live, 'remind-me-of', { reminder_text: 'Call the dentist', remind_at: at.toISOString() });
      expect(set).toMatchObject({ success: true });
      expect(set).not.toHaveProperty('awaiting_approval');

      const store = createReminderStore(live.storage.db!);
      const [reminder] = store.listPending(10);
      expect(reminder).toMatchObject({
        text: 'Call the dentist', at: at.getTime(), state: 'pending',
        origin: { channel: 'chat', recipe_id: 'remind-me-of' },
      });
      expect(store.countPending()).toBe(1);
      // ⛔ The whole point: no task in Tasks or Today, nothing D-269 can call due.
      expect(live.work.listTasks({})).toEqual([]);
      const card = summaryOf(set as never);
      expect(card.Reminder).toBe('Call the dentist');
      expect(String(card.When)).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+ at \d{1,2}:\d{2} [AP]M$/u);
    } finally {
      await live.close();
    }
  }, 60_000);

  it('refuses a time that has passed, before anything is kept', async () => {
    const live = await bootMailFactsServer([], { installed: [foundationRecipe('remind-me-of')] });
    try {
      const set = await run(live, 'remind-me-of', {
        reminder_text: 'Call the dentist', remind_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      });
      expect(set).toMatchObject({ success: false });
      expect(JSON.stringify(set)).toContain('That time has passed');
      expect(createReminderStore(live.storage.db!).countPending()).toBe(0);
    } finally {
      await live.close();
    }
  }, 60_000);

  it('rings it once through the server’s channels, and the next minute sends nothing', async () => {
    const live = await bootMailFactsServer([], { installed: [foundationRecipe('remind-me-of')] });
    try {
      const at = Date.now() + 2 * MINUTE;
      await run(live, 'remind-me-of', { reminder_text: 'Call the dentist', remind_at: new Date(at).toISOString() });
      const store = createReminderStore(live.storage.db!);
      const [reminder] = store.listPending(1);

      const seen: Array<Record<string, unknown>> = [];
      live.storage.eventBus!.subscribe('d324-test', { kinds: ['notification.notify'] }, (event) => {
        seen.push(event as unknown as Record<string, unknown>);
      });
      const registered: string[] = [];
      let clock = Date.now();
      const delivery = await wireReminderDelivery({
        db: live.storage.db!,
        registry: {
          registerInterval: (spec) => { registered.push(spec.name); return () => undefined; },
          register: (service) => { registered.push(`${service.name}:${service.kind}`); },
        },
        notification: { dispatchers: live.collection.channelDispatchers! },
        now: () => clock,
      });
      // The drain stops the check in progress, beside the interval's own stop.
      expect(registered).toEqual(['reminders', 'reminders-drain:emitter']);

      expect(await delivery.tick()).toMatchObject({ due: 0 });
      clock = at + 30_000;
      expect(await delivery.tick()).toMatchObject({ due: 1, delivered: 1 });
      expect(seen).toEqual([expect.objectContaining({
        kind: 'notification.notify', title: 'Reminder', text: 'Call the dentist', link_url: `#data/reminder/${reminder!.reminder_id}`,
      })]);
      expect(store.get(reminder!.reminder_id)).toMatchObject({ state: 'delivered', delivered_to: ['in_app'] });

      clock += MINUTE;
      expect(await delivery.tick()).toMatchObject({ due: 0, delivered: 0 });
      expect(seen).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);
});

describe('D-324 — a run that started on its own', () => {
  it('may set a reminder without asking, and asks before cancelling one', async () => {
    const live = await bootMailFactsServer([], {
      installed: [foundationRecipe('remind-me-of'), foundationRecipe('cancel-reminder')],
    });
    try {
      const set = await run(live, 'remind-me-of', {
        reminder_text: 'Pay the rent', remind_at: new Date(Date.now() + 3_600_000).toISOString(),
      }, ON_ITS_OWN('remind-me-of'));
      expect(set).toMatchObject({ success: true });
      expect(set).not.toHaveProperty('awaiting_approval');
      const store = createReminderStore(live.storage.db!);
      const [reminder] = store.listPending(1);
      expect(reminder?.text).toBe('Pay the rent');

      // ⛔ `write`: moving or withdrawing one changes what the owner asked for.
      const held = await run(live, 'cancel-reminder', { reminder_id: reminder!.reminder_id }, ON_ITS_OWN('cancel-reminder'));
      expect(held).toHaveProperty('awaiting_approval');
      expect(store.get(reminder!.reminder_id)?.state).toBe('pending');

      // The owner, in chat, is asked first: a cancel is a write, and their chat follows its approval.
      const asked = await run(live, 'cancel-reminder', { reminder_id: reminder!.reminder_id });
      expect(asked).toHaveProperty('awaiting_approval');
      expect(store.get(reminder!.reminder_id)?.state).toBe('pending');

      // The owner, from the app, cancels it without being asked.
      const cancel = await run(live, 'cancel-reminder', { reminder_id: reminder!.reminder_id }, FROM_THE_APP);
      expect(cancel).toMatchObject({ success: true });
      expect(cancel).not.toHaveProperty('awaiting_approval');
      expect(summaryOf(cancel as never).Result).toBe('Cancelled: it will not ring.');
      expect(store.get(reminder!.reminder_id)?.state).toBe('cancelled');
    } finally {
      await live.close();
    }
  }, 60_000);
});
