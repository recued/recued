/** D-148 P4 — broadcast subscriber dispatch. */

import { describe, expect, it } from 'vitest';
import {
  ALL_BROADCAST_EVENT_KINDS,
  DEFAULT_SUBSCRIPTIONS,
} from '@recued/contracts';
import type { ServerEvent } from '@recued/contracts';
import { isChatThreadEvent } from '../chat/state.js';
import {
  WEBCLIENT_DEFAULT_SUBSCRIPTIONS,
  createBroadcastSubscriber,
} from '../realtime/subscriber.js';

const sortUnique = (xs: readonly string[]): string[] => [...new Set(xs)].sort();

describe('D-148 P4 — broadcast subscriber', () => {
  it('default subscription set covers live webclient consumers', () => {
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('approval');
    // D-410 slice 4a — a case's Chat re-reads its case when the server says it changed.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('ai_automation.case_changed');
    // D-410 slice 10 — Today's "Waiting to go" reads its list again when the server says what waits moved.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('ai_automation.waiting_changed');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('cert.rotation_notice');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('exposure_changed');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('notification.ask');
    // D-410 slice 10, part 3 — an ask listed with no notice anywhere: Approvals, the top bar and Reception read again.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('notification.ask_listed');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('reception.endpoint_changed');
    // D-261 — the page of a run approved in advance reads it again when the server says it changed.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('reviewed_run_changed');
    // R2 build step 4c.4 — the #recipes route's runnability pills patch in
    // place from the carried snapshot (M-CHAT-1: listener lands with this).
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('recipe_runnability_changed');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('token.rotated');
    // D-181 slice 5b — the Runs "Active" section re-lists off the live
    // long-op governor deltas, so `execution` is now a required webclient
    // subscription (previously a deliberately-excluded dead kind).
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('execution');
    // Bridge channel deliberately excluded — bridges aren't surfaced
    // through webclient UI today.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).not.toContain('bridge' as never);
  });

  // M-XSURF-1 follow-on — transport subscription parity is necessary but
  // not sufficient. The contract-level DEFAULT_SUBSCRIPTIONS remains the
  // paired-client catch-all; the webclient list is narrower and should not
  // keep legacy kinds that have no webclient listener.
  it('ratchet: webclient subscriptions are known bus kinds and legacy dead kinds stay out', () => {
    const all = sortUnique(ALL_BROADCAST_EVENT_KINDS);

    // `DEFAULT_SUBSCRIPTIONS` is the canonical paired-client set — also the
    // whole enum (the bridge is the only deliberately-narrow surface, pinned
    // by its own ratchet in `apps/bridge`).
    expect(sortUnique(DEFAULT_SUBSCRIPTIONS)).toEqual(all);

    for (const kind of WEBCLIENT_DEFAULT_SUBSCRIPTIONS) {
      expect(ALL_BROADCAST_EVENT_KINDS).toContain(kind);
    }
    // `execution` graduated from this dead set in D-181 slice 5b (the Runs
    // "Active" section listens for it); `warehouse` + `memory` graduated in R18
    // (the #data route live-updates its lists + open timeline off them). Only the
    // legacy `notification` approval-bus kind still has no webclient listener.
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).not.toContain('notification' as never);
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('warehouse');
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain('memory');

    // No duplicate kinds crept into either list (dedup would otherwise shrink
    // it below the source length).
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toHaveLength(
      sortUnique(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).length,
    );
    expect(DEFAULT_SUBSCRIPTIONS).toHaveLength(all.length);
  });

  // ⛔⛔ DERIVED, NOT ENUMERATED. `chat.data_diagnosis_resolved` shipped into
  // the reducer on 2026-07-24 and was never added to the subscription list, so
  // the server never fanned it and the handler sat unreachable until
  // 2026-08-11. Every check above is a hand-written `.toContain()`, and a list
  // of remembered names cannot catch the one nobody remembered — it fails only
  // where someone already knew to look.
  //
  // 🔑 So ask the CODE which kinds it handles. `isChatThreadEvent` is the
  // reducer's own predicate; anything it accepts must be subscribed, or the
  // branch behind it is dead on the wire. A new chat kind now fails here the
  // moment it is handled, without anyone updating this test.
  it('ratchet: every chat kind the reducer HANDLES is actually subscribed', () => {
    const subscribed = new Set<string>(WEBCLIENT_DEFAULT_SUBSCRIPTIONS);
    const handled = ALL_BROADCAST_EVENT_KINDS.filter((kind) =>
      isChatThreadEvent({ kind } as unknown as ServerEvent));

    // Guard the guard: if the predicate stops recognising anything, the loop
    // below passes vacuously and this ratchet silently stops ratcheting.
    expect(handled.length).toBeGreaterThanOrEqual(10);

    for (const kind of handled) {
      expect(subscribed, `reducer handles '${kind}' but the webclient never asks for it`)
        .toContain(kind);
    }
  });

  it('on(kind) only fires for matching kind', () => {
    const sub = createBroadcastSubscriber();
    const seen: unknown[] = [];
    sub.on('execution', (e) => seen.push(e));
    sub.dispatch({ kind: 'execution', recipe_id: 'r1', run_id: 'u1', op: 'progress', cursor: 1 });
    sub.dispatch({ kind: 'memory', subkind: 'audit', id: 'm1', cursor: 2 });
    expect(seen.length).toBe(1);
    expect((seen[0] as { run_id: string }).run_id).toBe('u1');
  });

  it('onAny fires for every kind', () => {
    const sub = createBroadcastSubscriber();
    let n = 0;
    sub.onAny(() => (n += 1));
    sub.dispatch({ kind: 'execution', recipe_id: 'r1', run_id: 'u1', op: 'progress', cursor: 1 });
    sub.dispatch({ kind: 'memory', subkind: 'audit', id: 'm1', cursor: 2 });
    expect(n).toBe(2);
  });

  it('listener unsubscribe is honored', () => {
    const sub = createBroadcastSubscriber();
    const seen: unknown[] = [];
    const off = sub.on('approval', (e) => seen.push(e));
    sub.dispatch({ kind: 'approval', subkind: 'pending', id: 'a1', cursor: 1 });
    off();
    sub.dispatch({ kind: 'approval', subkind: 'pending', id: 'a2', cursor: 2 });
    expect(seen.length).toBe(1);
  });

  it('malformed inbound message is dropped', () => {
    const sub = createBroadcastSubscriber();
    let n = 0;
    sub.onAny(() => (n += 1));
    sub.dispatch(null);
    sub.dispatch('not-a-server-event');
    sub.dispatch({ /* missing kind */ recipe_id: 'r1' });
    expect(n).toBe(0);
  });

  /** ⛔⛔ THE WILDCARD IS WHERE AN UNKNOWN KIND WOULD ESCAPE, AND THE OLD GUARD
   *  LET IT. `isServerEvent` asserted `m is ServerEvent` off `typeof kind ===
   *  'string'` alone, so `{ kind: 'not_a_kind' }` reached every `onAny`
   *  listener typed as `(event: ServerEvent) => void`. It was invisible because
   *  the per-kind `Map` misses an unknown kind anyway and this app registers no
   *  wildcard listener in production — the test above proves the guard on
   *  SHAPE, and nothing proved it on VOCABULARY.
   *
   *  🔑 `dispatch`'s own doc already promised this ("kind is in
   *  `BROADCAST_EVENT_KIND_SET`"), and the bridge's self-described
   *  "near-verbatim replica" already enforced it. The comment was the spec; the
   *  code was one conjunct short. */
  it('an inbound kind outside the contract vocabulary never reaches a listener', () => {
    const sub = createBroadcastSubscriber();
    let wildcard = 0;
    sub.onAny(() => (wildcard += 1));
    sub.dispatch({ kind: 'not_a_broadcast_kind', cursor: 1 });
    sub.dispatch({ kind: 'execution.complete', cursor: 2 }); // a spec pseudo-name
    expect(wildcard, 'an unknown kind must not be narrowed to ServerEvent').toBe(0);
    // And a real kind still lands, so the guard is not simply refusing everything.
    sub.dispatch({ kind: 'execution', recipe_id: 'r1', run_id: 'u1', op: 'progress', cursor: 3 });
    expect(wildcard).toBe(1);
  });

  it('listener throw is isolated; subsequent listeners still fire', () => {
    const sub = createBroadcastSubscriber();
    sub.on('execution', () => {
      throw new Error('boom');
    });
    let n = 0;
    sub.on('execution', () => (n += 1));
    sub.dispatch({ kind: 'execution', recipe_id: 'r1', run_id: 'u1', op: 'progress', cursor: 1 });
    expect(n).toBe(1);
  });

  it('size() reports listener counts', () => {
    const sub = createBroadcastSubscriber();
    sub.on('approval', () => {});
    sub.on('approval', () => {});
    sub.onAny(() => {});
    expect(sub.size('approval')).toBe(2);
    expect(sub.size('warehouse')).toBe(0);
    expect(sub.size()).toBe(3);
  });
});
