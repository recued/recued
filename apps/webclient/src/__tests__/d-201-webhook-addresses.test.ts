/** D-201 Slice 10CC — the addresses a webhook's card offers, in which order,
 *  and what it says each side still needs. The card itself is in
 *  `d-174-p3-connections-route.test.ts`. */
import { describe, expect, it } from 'vitest';
import type { WebhookIngressView, WebhookOwnNetworkView } from '@recued/contracts';
import { blockerLabel } from '../connections/webhooks-panel.js';
import { webhookAddressList } from '../connections/webhook-addresses.js';

const PATH = '/v1/webhooks/opaquePublicId_0123456789abcdef0';
const HOME = `http://192.168.1.20:7777${PATH}`;
const LINK = `http://100.101.102.103:7777${PATH}`;
const COMPUTER = `http://127.0.0.1:7777${PATH}`;
const PUBLIC = `https://hooks.example${PATH}`;
const DOWN = ['webhooks_switched_off', 'public_url_unavailable', 'public_reachability_disabled', 'tls_unavailable'] as const;

const list = (input: {
  endpoint?: string | null;
  own?: Partial<WebhookOwnNetworkView>;
  complete?: boolean;
  matches?: boolean;
  publicBlockers?: WebhookIngressView['readiness']['blockers'];
}) => webhookAddressList({
  endpoint_url: input.endpoint ?? null,
  own_network: {
    addresses: [
      { url: HOME, kind: 'network' },
      { url: LINK, kind: 'private_link' },
      { url: COMPUTER, kind: 'computer' },
    ],
    confirmed_url: null,
    blockers: [],
    ...input.own,
  },
  readiness: {
    registration_complete: input.complete ?? false,
    registration_endpoint_matches: input.matches ?? false,
    public_blockers: input.publicBlockers ?? [],
  } as unknown as WebhookIngressView['readiness'],
})!;
const keys = (input: Parameters<typeof list>[0]): string[] =>
  list(input).rows.map((row) => `${row.key}${row.in_use ? ' (in use)' : ''}`);

describe('D-201 Slice 10CC — the addresses a webhook’s sender can have', () => {
  it('shows none for a sender that is always on the internet, and from an older server', () => {
    expect(webhookAddressList({
      endpoint_url: PUBLIC,
      readiness: {} as unknown as WebhookIngressView['readiness'],
    })).toBeNull();
  });

  it('puts what works first', () => {
    // Nothing public: the own network, and no row for an address there is not.
    expect(keys({ publicBlockers: [...DOWN] })).toEqual(['network', 'private_link', 'computer']);
    // A public address that takes nothing yet comes after those that do.
    expect(keys({ endpoint: PUBLIC, publicBlockers: ['public_reachability_disabled'] }))
      .toEqual(['network', 'private_link', 'computer', 'public']);
    expect(keys({ endpoint: PUBLIC })).toEqual(['public', 'network', 'private_link', 'computer']);
  });

  it('puts the one its sender has at the top, and says when the server lost it', () => {
    const registered = { complete: true, matches: true, endpoint: PUBLIC };
    expect(keys(registered)).toEqual(['public (in use)', 'network', 'private_link', 'computer']);
    expect(keys({ ...registered, own: { confirmed_url: COMPUTER } }))
      .toEqual(['computer (in use)', 'public', 'network', 'private_link']);
    // A second address of the same computer: given, still there, not on offer.
    const second = `http://192.168.1.31:7777${PATH}`;
    expect(list({ ...registered, own: { confirmed_url: second } }).rows[0])
      .toMatchObject({ key: 'given', url: second, in_use: true, offered: false });
    // The home router gave this computer another address.
    expect(list({ ...registered, matches: false, own: { confirmed_url: second } }).rows[0])
      .toMatchObject({
        key: 'given', url: second, in_use: false, offered: false,
        hint: 'Your server no longer has this address.',
      });
  });

  it('tells two addresses of one kind apart', () => {
    expect(keys({
      publicBlockers: [...DOWN],
      own: { addresses: [
        { url: LINK, kind: 'private_link' },
        { url: `http://100.64.0.9:7777${PATH}`, kind: 'private_link' },
      ] },
    })).toEqual(['private_link', 'private_link-2']);
  });

  it('says what a side still needs, but for the one its sender is on', () => {
    const own = { blockers: ['own_network_disabled'] as const };
    // No public address: the missing certificate is the same thing to mend.
    const publicNeeds = { side: 'public', blockers: DOWN.slice(0, 3) };
    const ownNeeds = { side: 'own_network', blockers: ['own_network_disabled'] };
    expect(list({ publicBlockers: [...DOWN], own }).missing).toEqual([ownNeeds, publicNeeds]);
    expect(list({ publicBlockers: [...DOWN] }).missing).toEqual([publicNeeds]);
    expect(list({ endpoint: PUBLIC, publicBlockers: ['tls_unavailable'] }).missing)
      .toEqual([{ side: 'public', blockers: ['tls_unavailable'] }]);
    // Its sender is at home: the card's own line says what that side lacks.
    expect(list({ publicBlockers: [...DOWN], own: { ...own, confirmed_url: HOME }, complete: true }).missing)
      .toEqual([publicNeeds]);
    expect(list({ endpoint: PUBLIC, publicBlockers: [...DOWN], own, complete: true }).missing)
      .toEqual([ownNeeds]);
    expect(list({ endpoint: PUBLIC }).missing).toEqual([]);
  });

  it('has the owner’s words for each', () => {
    expect(blockerLabel.own_network_disabled).toMatch(/^Tick LAN for \/webhooks/u);
    expect(blockerLabel.own_network_listener_unavailable).toContain('own network');
    expect(blockerLabel.webhooks_switched_off).toContain('webhooks_enabled = true');
    for (const words of Object.values(blockerLabel)) expect(words).not.toMatch(/_unavailable|canonical/u);
  });
});
