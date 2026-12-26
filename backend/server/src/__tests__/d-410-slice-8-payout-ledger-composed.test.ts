/** D-410 slice 8, part 2 — the composed server hands its gate Recued's own ledger of payouts (spec §3.6), kept in the
 *  server's own database: the execute deps the catalog gate is built from carry it. */
import { afterEach, describe, expect, it } from 'vitest';

import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const servers: Array<Awaited<ReturnType<typeof bootMailFactsServer>>> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

describe('D-410 slice 8, part 2 — the composed server keeps a ledger of payouts', () => {
  it('its execute deps carry the store, which keeps a payout and finds it by its record', async () => {
    const server = await bootMailFactsServer([], {});
    servers.push(server);
    const ledger = server.execution.executeDeps.payoutLedger;
    expect(ledger).toBeDefined();
    const payout_id = ledger!.record({
      operation_id: 'recued-core/stripe-connect-platform.stripe_api.post_transfers', catalog_slug: 'stripe-connect-platform',
      connection: 'stripe', term: 'pay_out', payee_key: 'id:acct_ana', amount_minor: '12500', currency: 'USD',
      settles_kind: 'order', settles_id: 'ORDER_95', status: 'paid', actor: 'user_self', channel: 'chat',
    });
    expect(ledger!.forRecord({ catalog_slug: 'stripe-connect-platform', connection: 'stripe', settles_kind: 'order',
      settles_id: 'ORDER_95', payee_key: 'id:acct_ana' }).map((entry) => entry.payout_id)).toEqual([payout_id]);
  });
});
