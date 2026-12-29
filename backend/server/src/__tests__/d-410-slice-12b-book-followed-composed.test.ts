/** D-410 slice 12b — a payment is written down while a reminder for it waits for the owner's yes, through the composed server:
 *
 *      an open invoice → the sweep's case → its due date → the owner's ask → the invoice settled in its book → the server
 *        tells of the changed record → the ask is taken back a moment later, with no sweep.
 *
 *  ⛔ LIVE, 2026-12-26: it waited for the sweep, up to five minutes on. A goal had looked at the same payment by then, and its
 *  page told its owner to say no to a reminder that was gone. The book here is made up; only the network and the clock are
 *  scripted. The same for rent: `d-410-slice-12e-rent-composed.test.ts`. */
import type { RecipeDefinition } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecordsStore } from '../records/store.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DESK: RecipeDefinition = {
  recipe_id: 'd410-desk',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Front desk', description: 'Hands each new email to the AI automation the dish is.', author: 'recued-core',
    supported_platforms: [], ai_automation: { version: 1 },
  },
  variables: {},
  event_triggers: [{ event: 'data.mail.**.created' }],
  prefetch_steps: [],
  steps: [{
    id: 'hand', op: 'core.mail.hand-to-ai-automation',
    args: { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' },
  }],
  output: { render: [{ type: 'summary', source: 'step.hand' }], sidebar: [] },
} as RecipeDefinition;

describe('D-410 slice 12b — a payment written down while its reminder waits, through the composed server', () => {
  it('⛔ the reminder is taken back a moment later, with no sweep; a change in another pack does nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.UTC(2026, 11, 14, 12));
    const invoice = {
      id: 'inv_1', ref: 'INV-1', client_name: 'Ana Lima', client_contact: 'ana@example.test', currency: 'GBP', status: 'open',
      outstanding: '400.0000', due_on: '2026-12-15', total: '400.0000',
    };
    const f = await bootMailFactsServer([DESK], {
      aiAutomation: { [DESK.recipe_id]: {
        switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool', reminds_invoices: { from: 'work' },
      } },
      sendCapable: true,
      invoiceRecords: {
        getNamespaceState: () => ({ state: 'ready' }), ownerSearch: () => ({ records: invoice.status === 'open' ? [{ ...invoice }] : [] }),
        ownerGet: () => ({ ...invoice }),
      } as unknown as RecordsStore,
    });
    servers.push(f);
    await f.firstSync([], []);
    const { service, invoiceReminders } = f.automation!; const block = f.execution.notificationBlock!;
    const asks = async (): Promise<(string | undefined)[]> => (await block.listUnresolvedAsks()).map((ask) => ask.message.title);
    const changed = (pack_slug: string): void => {
      f.storage.eventBus.emit({ kind: 'records', publisher: 'recued-core', pack_slug, entity: 'invoice', op: 'update', id: invoice.id });
    };

    await invoiceReminders!.sweep();
    // The day it is due, past 9:00 wherever the owner is.
    vi.setSystemTime(Date.UTC(2026, 11, 16, 12));
    service.kick();
    await service.settled();
    const asked = ['Send a payment reminder for invoice INV-1?'];
    expect(await asks()).toEqual(asked);

    const sweep = vi.spyOn(invoiceReminders!, 'sweep');
    Object.assign(invoice, { status: 'settled', outstanding: '0.0000' });
    changed('rental-book');
    await new Promise((resolve) => { setTimeout(resolve, 1_500); });
    expect(await asks()).toEqual(asked);
    changed('invoice-book');
    await vi.waitFor(async () => expect(await asks()).toEqual([]), { timeout: 5_000 });
    expect(sweep).not.toHaveBeenCalled();
  }, 60_000);
});
