/** D-410 slice 10, part 3, step 3a — an ask that is LISTED AND SENT NOWHERE (`AskExtras.listed_only`), driven against
 *  the real block and the real app channel.
 *
 *  A held batch's Hold keeps each call waiting with its own approval and no notice of its own (the owner's ruling,
 *  2026-12-08): listed in Approvals and on its case's card, and nothing more. So the ask is stored and listed as any
 *  ask, and reaches no messenger, no Bridge and no passive notice, whatever the owner's settings; the app's lists hear
 *  of it by `notification.ask_listed`, a kind no Bridge names, and never by `notification.ask`, which a Bridge shows as
 *  a notice.
 *
 *  ⛔ Every "nothing reached X" below has its control: the same settings with an ordinary ask DO reach X. Without one,
 *  "nothing reached the bridge" is equally true of a harness in which nothing ever could. */

import { createInMemoryCollection } from '@recued/storage';
import { describe, expect, it } from 'vitest';
import {
  createAskStore,
  createNotificationBlock,
  createNotificationSettingsStore,
  type AskOption,
  type Channel,
  type ChannelName,
  type NotificationMessage,
  type NotificationSettings,
  type PendingAsk,
} from '../index.js';
import { createUiChannel, type UiNotificationEvent } from '../channels/ui.js';

const message: NotificationMessage = { title: 'Approve: Reply to an email', text: 'Reply Desk wants to reply.' };
const options: readonly AskOption[] = [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }];
const HANDLER_KIND = 'test.listed';
const handlerRef = { kind: HANDLER_KIND, payload: { checkpoint_id: 'cp-1', run_id: 'run-1' } };
const LISTED = { listed_only: true } as const;

interface Recorded extends Channel {
  notifyMessages: NotificationMessage[];
  askDeliveries: string[];
}
const recorded = (name: ChannelName, capability: 'inline' | 'notify-only'): Recorded => {
  const c: Recorded = {
    name, capability, owns_llm_egress: false,
    notifyMessages: [], askDeliveries: [],
    async deliverNotify(m) { c.notifyMessages.push(m); },
    async deliverAsk(id) { c.askDeliveries.push(id); },
    async closeAsk() {},
  } as Recorded;
  return c;
};

/** How the owner set the surfaces up:
 *  - `messengers`: Slack takes approvals, Telegram only notifications (an ask-capable channel with approval off, which
 *    gets a passive "an approval is pending" line), and the Bridge, with no roster, a notify-only channel's passive ping.
 *  - `bridge_asks`: one paired Bridge that takes approvals (the per-Bridge `deliverAsk`).
 *  - `bridge_pings`: one paired Bridge with notifications on and approvals off (the per-Bridge passive ping). */
type Setup = 'messengers' | 'bridge_asks' | 'bridge_pings';

const build = async (setup: Setup, opts: { hold?: boolean } = {}) => {
  const store = createAskStore(createInMemoryCollection<PendingAsk>());
  const bus: UiNotificationEvent[] = [];
  const ui = createUiChannel({ busSink: (event) => { bus.push(event); } });
  const slack = recorded('slack', 'inline');
  const telegram = recorded('telegram', 'inline');
  const bridge = recorded('bridge', 'notify-only');
  const settings = createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>());
  await settings.setChannelMode('slack' as never, { notification: true, approval: true });
  await settings.setChannelMode('telegram' as never, { notification: true, approval: false });
  if (setup === 'messengers') await settings.setChannelMode('bridge' as never, { notification: true, approval: true });
  if (setup === 'bridge_asks') await settings.setBridgeMode('bridge-1', { notification: true, approval: true });
  if (setup === 'bridge_pings') await settings.setBridgeMode('bridge-1', { notification: true, approval: false });
  let n = 0;
  const handled: string[] = [];
  const block = createNotificationBlock({
    askStore: store,
    channels: [ui, slack, telegram, bridge],
    settingsStore: settings,
    now: () => 1000,
    mintAskId: () => `ask-${String(++n)}`,
    ...(setup !== 'messengers'
      ? { bridgeRosterProbe: async () => [{ client_token_id: 'bridge-1', label: 'laptop', connected: true }] }
      : {}),
    shouldHoldAsk: () => opts.hold === true,
  });
  block.registerAskHandler(HANDLER_KIND, async (_payload, answer) => { handled.push(answer.option); });
  /** Everything that reached anyone but the app's list. */
  const elsewhere = () => ({
    slack: [...slack.askDeliveries, ...slack.notifyMessages.map((m) => m.text)],
    telegram: [...telegram.askDeliveries, ...telegram.notifyMessages.map((m) => m.text)],
    bridge: [...bridge.askDeliveries, ...bridge.notifyMessages.map((m) => m.text)],
  });
  return { block, store, bus, slack, telegram, bridge, elsewhere, handled };
};

describe('D-410 slice 10, part 3 — a listed ask is kept and listed, and sent nowhere', () => {
  it('stored open as any ask, listed among the unresolved, its one channel the app\'s list', async () => {
    const { block, store } = await build('messengers');
    const { ask_id } = await block.ask(message, options, handlerRef, undefined, LISTED);
    const kept = await store.get(ask_id);
    expect(kept).toMatchObject({ status: 'open', listed_only: true, fanout_channels: ['ui'], options });
    expect((await block.listUnresolvedAsks()).map((ask) => ask.ask_id)).toEqual([ask_id]);
  });

  it('the app\'s list hears of it as listed, never as an ask, and nothing reaches a messenger or the Bridge', async () => {
    const { block, bus, elsewhere } = await build('messengers');
    const { ask_id } = await block.ask(message, options, handlerRef, undefined, LISTED);
    expect(bus).toEqual([{ kind: 'notification.ask_listed', ask_id }]);
    expect(elsewhere()).toEqual({ slack: [], telegram: [], bridge: [] });
  });

  it('control: an ordinary ask with the same settings does reach each of them, so the silence above is the flag\'s', async () => {
    const { block, bus, elsewhere } = await build('messengers');
    const { ask_id } = await block.ask(message, options, handlerRef);
    expect(bus.map((event) => event.kind)).toEqual(['notification.ask']);
    const reached = elsewhere();
    expect(reached.slack).toEqual([ask_id]);
    expect(reached.telegram).toHaveLength(1);
    expect(reached.bridge).toHaveLength(1);
  });

  it.each([['bridge_asks' as const], ['bridge_pings' as const]])(
    'a paired Bridge (%s) gets nothing of it, where an ordinary ask reaches it', async (setup) => {
      const listed = await build(setup);
      await listed.block.ask(message, options, handlerRef, undefined, LISTED);
      expect(listed.elsewhere().bridge).toEqual([]);
      const ordinary = await build(setup);
      await ordinary.block.ask(message, options, handlerRef);
      expect(ordinary.elsewhere().bridge).toHaveLength(1);
    },
  );

  it('quiet hours hold nothing of it: the list hears of it at once, where an ordinary ask waits', async () => {
    const listed = await build('messengers', { hold: true });
    const { ask_id } = await listed.block.ask(message, options, handlerRef, undefined, LISTED);
    expect(listed.bus).toEqual([{ kind: 'notification.ask_listed', ask_id }]);
    expect(listed.elsewhere()).toEqual({ slack: [], telegram: [], bridge: [] });
    const ordinary = await build('messengers', { hold: true });
    await ordinary.block.ask(message, options, handlerRef);
    expect(ordinary.bus).toEqual([]);
  });

  it('answered, it closes on the app\'s list as any ask does, and its answer reaches its handler', async () => {
    const { block, bus, handled } = await build('messengers');
    const { ask_id } = await block.ask(message, options, handlerRef, undefined, LISTED);
    expect(await block.submitAnswer({ ask_id, option: 'approve', via: 'ui' })).toBe('answered');
    expect(bus.slice(1)).toEqual([{ kind: 'notification.ask_closed', ask_id }]);
    expect(handled).toEqual(['approve']);
  });

  it('after a restart it is listed again, never delivered, while an ordinary open ask is delivered again', async () => {
    const { block, bus, slack, elsewhere } = await build('messengers');
    const { ask_id: listedId } = await block.ask(message, options, handlerRef, undefined, LISTED);
    const { ask_id: ordinaryId } = await block.ask(message, options, handlerRef);
    bus.length = 0;
    slack.askDeliveries.length = 0;
    await block.recoverPendingAsks();
    expect(bus.filter((event) => 'ask_id' in event && event.ask_id === listedId))
      .toEqual([{ kind: 'notification.ask_listed', ask_id: listedId }]);
    expect(bus.filter((event) => 'ask_id' in event && event.ask_id === ordinaryId).map((event) => event.kind))
      .toEqual(['notification.ask']);
    expect(elsewhere().slack).toEqual([ordinaryId]);
  });

  it('its reserved id replays as the same ask only while it is still listed only', async () => {
    const { block, elsewhere } = await build('messengers');
    const reserved = { ...LISTED, reserved_ask_id: 'ask-reserved' };
    expect(await block.ask(message, options, handlerRef, undefined, reserved)).toEqual({ ask_id: 'ask-reserved' });
    expect(await block.ask(message, options, handlerRef, undefined, reserved)).toEqual({ ask_id: 'ask-reserved' });
    await expect(block.ask(message, options, handlerRef, undefined, { reserved_ask_id: 'ask-reserved' }))
      .rejects.toThrow('already stored for a different ask');
    expect(elsewhere()).toEqual({ slack: [], telegram: [], bridge: [] });
  });
});
