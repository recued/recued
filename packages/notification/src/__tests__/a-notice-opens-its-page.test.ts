/** 2026-12-25 — a notice that names a page of the owner's app (`#…`) opens it there, and on every other channel carries
 *  it behind the server's public address, or no link. Before, it went out as it was: a mail ended with "#reception/jobs". */
import { createInMemoryCollection } from '@recued/storage';
import { describe, expect, it } from 'vitest';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type Channel, type ChannelName, type NotificationMessage, type NotificationSettings, type PendingAsk, type UiNotificationEvent,
} from '../index.js';

const PAGE = '#reception/followups/payment';

const world = async (ownerAppAddress?: () => string | null, browsers: readonly string[] = []) => {
  const inTheApp: UiNotificationEvent[] = [];
  const sent: Record<string, NotificationMessage[]> = { telegram: [], email: [], bridge: [] };
  const asked: Record<string, NotificationMessage[]> = { telegram: [], email: [], bridge: [] };
  const beside = (name: ChannelName, capability: Channel['capability']): Channel => ({
    name, capability,
    deliverNotify: async (message: NotificationMessage) => { sent[name]!.push(message); },
    deliverAsk: async (_ask_id: string, message: NotificationMessage) => { asked[name]?.push(message); }, closeAsk: async () => {},
  } as unknown as Channel);
  const settingsStore = createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>());
  for (const name of ['telegram', 'email'] as const) await settingsStore.setChannelMode(name, { notification: true, approval: true });
  await settingsStore.setChannelMode('bridge', { notification: true });
  for (const id of browsers) await settingsStore.setBridgeMode(id, { notification: true, approval: true });
  const block = createNotificationBlock({
    askStore: createAskStore(createInMemoryCollection<PendingAsk>()), settingsStore,
    channels: [createUiChannel({ busSink: event => { inTheApp.push(event); } }), beside('telegram', 'inline'),
      beside('email', 'landing-page'), beside('bridge', 'notify-only')],
    ...(ownerAppAddress !== undefined ? { ownerAppAddress } : {}),
    ...(browsers.length > 0 ? { bridgeRosterProbe: async () => browsers.map(id => ({ client_token_id: id, label: id, connected: true })) } : {}),
  });
  const links = () => Object.fromEntries(Object.entries(sent).map(([name, messages]) => [name, messages.map(message => message.link_url)]));
  const inApp = () => inTheApp.map(event => 'message' in event ? event.message.link_url : undefined);
  return { block, links, inApp, sent, asked };
};

describe('a notice that names a page of the owner’s app', () => {
  it('opens the page in the app, and goes behind the server’s address elsewhere, as it is when the notice goes', async () => {
    let address: string | null = 'https://studio.example/';
    const h = await world(() => address);
    await h.block.notify({ title: 'Customer payment needs follow-up', text: 'Ada Lindqvist — INV-101.', link_url: PAGE });
    expect(h.inApp()).toEqual([PAGE]);
    expect(h.links()).toEqual({ telegram: [`https://studio.example/${PAGE}`], email: [`https://studio.example/${PAGE}`],
      bridge: [`https://studio.example/${PAGE}`] });
    address = 'https://ada.recued.net';
    await h.block.notify({ text: 'Again.', link_url: PAGE });
    expect(h.links()).toMatchObject({ telegram: [expect.anything(), `https://ada.recued.net/${PAGE}`] });
  });

  const NO_ADDRESS: ReadonlyArray<readonly [string, (() => string | null) | undefined]> = [
    ['has no public address', () => null], ['has an empty one', () => ''],
    ['cannot say it', () => { throw new Error('not ready'); }], ['was given none to ask', undefined],
  ];
  it.each(NO_ADDRESS)('carries no link elsewhere while the server %s, and still goes', async (_case, address) => {
    const h = await world(address);
    await h.block.notify({ title: 'Backup health needs attention', text: 'No copy for 9 days.', link_url: '#settings/backup' });
    expect(h.inApp()).toEqual(['#settings/backup']);
    for (const name of ['telegram', 'email', 'bridge']) {
      expect(h.sent[name]).toEqual([{ title: 'Backup health needs attention', text: 'No copy for 9 days.' }]);
    }
  });

  it('does the same for a question, whose answer link stays', async () => {
    for (const [address, link_url] of [['https://studio.example', 'https://studio.example/#automation/schedules'], [null, undefined]] as const) {
      const h = await world(() => address);
      await h.block.ask({ title: 'Runs were missed', text: 'Two schedules did not run.', link_url: '#automation/schedules' },
        [{ id: 'run', label: 'Run them now' }], { kind: 'missed.run', payload: {} });
      expect(h.inApp()).toEqual(['#automation/schedules']);
      for (const name of ['telegram', 'email']) expect(h.asked[name]!.map(message => message.link_url)).toEqual([link_url]);
    }
  });

  it('does the same for each browser that is paired: a notice and a question', async () => {
    for (const [address, link_url] of [['https://studio.example', `https://studio.example/${PAGE}`], [null, undefined]] as const) {
      const h = await world(() => address, ['at-home', 'at-work']);
      await h.block.notify({ text: 'Ada Lindqvist — INV-101.', link_url: PAGE });
      await h.block.ask({ text: 'Send the reminder?', link_url: PAGE }, [{ id: 'yes', label: 'Send it' }], { kind: 'reminder', payload: {} });
      expect(h.inApp()).toEqual([PAGE, PAGE]);
      for (const messages of [h.sent.bridge!, h.asked.bridge!]) expect(messages.map(message => message.link_url)).toEqual([link_url, link_url]);
    }
  });

  it('leaves another link as it is, on every channel, and a kept notice its own page', async () => {
    const h = await world(() => 'https://studio.example');
    await h.block.notify({ text: 'A', link_url: 'https://news.example/#top' });
    await h.block.notify({ text: 'B', link_url: 'https://studio.example/#views/view_1' }, undefined,
      { persisted_activity_id: 'a1', ui_link_url: '#views/view_1' });
    await h.block.notify({ text: 'C' });
    expect(h.inApp()).toEqual(['https://news.example/#top', '#views/view_1', undefined]);
    expect(h.links()).toMatchObject({ email: ['https://news.example/#top', 'https://studio.example/#views/view_1', undefined] });
  });
});
