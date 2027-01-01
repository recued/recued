/** "Show hidden values" on an approval: what the owner asked to see is on the page that asked, and for no longer than they want. */
import { HIDDEN_SECRET_VALUE, RpcError, type ServerPendingAsk } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createHiddenValues } from '../approvals/hidden-values.js';

const ask = (over: Partial<ServerPendingAsk> = {}): ServerPendingAsk => ({
  ask_id: 'ask-1', text: 'Approve?', options: [], created_at: 1, details: [{ label: 'Password', value: HIDDEN_SECRET_VALUE }], ...over });
const OPEN = [{ label: 'Password', value: 'sesame-1' }];
const page = (read = vi.fn(async (_args: { ask_id: string }): Promise<{ details: ServerPendingAsk['details'] | null }> => ({ details: OPEN }))) => {
  const redraw = vi.fn(), values = createHiddenValues(read, redraw);
  return { read, redraw, forget: values.forget, press: (one = ask()) => values.of(one).handlers.onHiddenValues!(), rows: (one = ask()) => values.of(one).options.shownDetails };
};

describe('what an approval hides, once the owner asks for it', () => {
  it('is shown, hidden again, and asked for anew the next time', async () => {
    const { read, redraw, press, rows } = page();
    expect(rows()).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    await press();
    expect(rows()).toEqual(OPEN);
    await press();
    expect(rows()).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    await press();
    expect(rows()).toEqual(OPEN);
    expect(read.mock.calls).toEqual([[{ ask_id: 'ask-1' }], [{ ask_id: 'ask-1' }]]);
    expect(redraw).toHaveBeenCalledTimes(3);
  });

  it('⛔ is shown for that approval alone, covered again once it changes, and gone with the page', async () => {
    const { press, rows, forget } = page();
    await press();
    expect(rows(ask({ ask_id: 'ask-2' }))).toBeUndefined();
    expect(rows(ask({ text: 'Approve something else?' }))).toBeUndefined();
    expect(rows(ask({ details: [{ label: 'Pin', value: HIDDEN_SECRET_VALUE }] }))).toBeUndefined();
    forget();
    expect(rows()).toBeUndefined();
  });

  it('can be tried again when it could not be read: nothing came back, or the connection was lost', async () => {
    for (const read of [async () => ({ details: null }), async () => { throw new RpcError('transport', 'Gone.'); }]) {
      const { redraw, press, rows } = page(vi.fn(read));
      await expect(press()).rejects.toThrow();
      expect(rows()).toBeUndefined();
      expect(redraw).not.toHaveBeenCalled();
    }
  });

  it('says why not where trying again would not help: a server without it, or an approval that kept its covers alone', async () => {
    const lacks = async () => { throw new RpcError('unknown_method', 'Unknown rpc method: notification.askHiddenValues', 404); };
    for (const [read, why] of [[lacks, 'This needs a newer Recued server. Update your server, then try again.'],
      [async () => ({ details: ask().details! }), 'This approval was saved without them, so Recued cannot show them.']] as const) {
      const { redraw, press, rows } = page(vi.fn(read));
      expect(await press()).toBe(why);
      expect(rows()).toBeUndefined();
      expect(redraw).not.toHaveBeenCalled();
    }
  });

  it('has no button on a page that cannot ask for it', () => {
    expect(createHiddenValues(undefined, vi.fn()).of(ask())).toEqual({ handlers: {}, options: {} });
  });
});
