/** Connecting a service under a name another connection has: the form asks first, and
 *  what is saved is what the owner chose. */
import { describe, expect, it, vi } from 'vitest';
import { RpcError, type ConnectionView } from '@recued/contracts';

import { clickAction, connection, field, flush, mountPanel, type FakeEl, type MountOpts } from './helpers/vendor-prefilled-enroll-rig.js';

const answer = (host: FakeEl, choice: 'back' | 'keep' | 'replace') => clickAction(host, { action: `connections-taken-name-${choice}` });
const pressSave = async (host: FakeEl) => { clickAction(host, { action: 'connections-submit-form' }); await flush(30); };
const ASKS = 'data-connections-taken-name';

/** The form of a new API connection, filled in under the name "work". */
const fillIn = async (opts: MountOpts) => {
  const mounted = mountPanel(opts);
  const { host, panel } = mounted;
  await panel.whenLoaded(); await flush();
  clickAction(host, { action: 'connections-open-add' });
  clickAction(host, { action: 'connections-pick-kind', kind: 'api' });
  field(host, 'auth.type', 'bearer', 'SELECT');
  field(host, 'name', 'work');
  field(host, 'display_name', 'Work');
  field(host, 'config.base_url', 'https://api.new.test');
  field(host, 'auth.token', 'new-key');
  return mounted;
};
const saved = connection('work', { display_name: 'Work', base_url: 'https://api.saved.test' });

describe('a new connection under a taken name', () => {
  it.each([
    ['keep both', 'keep', [{ name: 'work-2', display_name: 'Work 2', if_name_taken: 'refuse' }]],
    ['replace it', 'replace', [{ name: 'work', display_name: 'Work', if_name_taken: 'replace' }]],
    ['go back', 'back', []],
  ] as const)('is asked about, and %s does what it says', async (_label, choice, expected) => {
    const { host, panel, calls } = await fillIn({ connections: [saved] });

    await pressSave(host);
    expect(calls.runEnroll).not.toHaveBeenCalled();
    expect(host.innerHTML).toContain('https://api.saved.test');
    expect(host.innerHTML).toMatch(/class="connections-dialog"[^>]* inert>/);

    answer(host, choice);
    await flush(30);
    expect(calls.runEnroll.mock.calls.map(([args]) => ({
      name: args.name, display_name: args.display_name, if_name_taken: args.if_name_taken,
    }))).toEqual(expected);
    expect(host.innerHTML).not.toContain(ASKS);
    if (choice === 'back') expect(panel.getState().dialog.values).toMatchObject({ name: 'work', 'auth.token': 'new-key' });
    panel.dispose();
  });

  it('is asked about when only the server knew of it, once the list has it too', async () => {
    let rows: ConnectionView[] = [];
    const { host, panel, calls } = await fillIn({ runList: async () => ({ connections: rows }) });
    calls.runEnroll.mockImplementationOnce(async () => {
      rows = [saved];
      throw new RpcError('conflict', 'You already have a connection named “work”. Choose another name.', 409, undefined, { name_taken: true });
    });

    await pressSave(host);

    expect(calls.runEnroll).toHaveBeenCalledOnce();
    expect(host.innerHTML).toContain(ASKS);
    expect(panel.getState().dialog.error).toBeNull();
    panel.dispose();
  });

  it('can only take the place of the Slack connection there is, whose name the form sets', async () => {
    const slack = connection('slack', { kind: 'notification', subtype: 'slack', display_name: 'Engineering' });
    const { host, panel, calls } = mountPanel({ connections: [slack] });
    await panel.whenLoaded(); await flush();
    clickAction(host, { action: 'connections-open-add' });
    clickAction(host, { action: 'connections-pick-kind', kind: 'notification' });
    clickAction(host, { action: 'connections-pick-subtype', subtype: 'slack' });
    for (const [key, value] of Object.entries({ display_name: 'Sales', 'config.channel_id': 'C0123', 'auth.token': 'xoxb-1', 'auth.app_token': 'xapp-1' })) {
      field(host, key, value);
    }

    await pressSave(host);
    expect(panel.getState().dialog.error).toBeNull();
    expect(host.innerHTML).toContain(ASKS);
    expect(host.innerHTML).not.toContain('connections-taken-name-keep');
    answer(host, 'replace');
    await flush(30);

    expect(calls.runEnroll).toHaveBeenCalledOnce();
    expect(calls.runEnroll.mock.calls[0]![0]).toMatchObject({ name: 'slack', display_name: 'Sales' });
    panel.dispose();
  });

  it('starts free when a service’s form opens a second time', async () => {
    const { panel } = mountPanel({ initialVendor: 'tavily', connections: [connection('tavily')] });
    await panel.whenLoaded(); await flush();
    expect(panel.getState().dialog.values).toMatchObject({ name: 'tavily-2', display_name: 'Tavily 2' });
    panel.dispose();
  });
});
