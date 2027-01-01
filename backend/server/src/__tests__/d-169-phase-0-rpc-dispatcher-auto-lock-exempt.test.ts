/** D-169 P0 - auto-lock idle exemption for bridge capability pushes, and for what a page reads by itself. */

import { describe, expect, it, vi } from 'vitest';
import { AUTO_LOCK_IDLE_EXEMPT, createRpcDispatcher } from '../rpc-dispatcher.js';

describe('D-169 P0 - AUTO_LOCK_IDLE_EXEMPT', () => {
  it('includes bridge.capabilityProfile.push', () => {
    expect(AUTO_LOCK_IDLE_EXEMPT.has('bridge.capabilityProfile.push')).toBe(true);
  });

  it('D-261: an open page that follows its run does not put the lock off, and the owner\'s answer does', async () => {
    const touchActivity = vi.fn(), answers = async () => ({});
    const dispatch = createRpcDispatcher<never, never>({ 'preapproval.get': answers, 'preapproval.decide': answers } as never, { touchActivity });
    expect((await dispatch('preapproval.get', {}, {} as never)).ok).toBe(true);
    expect(touchActivity).not.toHaveBeenCalled();
    await dispatch('preapproval.decide', {}, {} as never);
    expect(touchActivity).toHaveBeenCalledTimes(1);
  });
});
