import { describe, expect, it } from 'vitest';

import { createRecentErrors, errorsHealth } from '../recent-errors.js';

const HOUR = 3_600_000;

describe('the errors of the last 24 hours', () => {
  // ⛔ Live, 2026-12-23: nothing took from the number, so one request that failed as the server started stood until its next start.
  it('⛔ one is forgotten after a day, however long the server runs', () => {
    let now = 1_000 * HOUR; const errors = createRecentErrors(() => now);
    expect(errors.health()).toEqual({ error_count_24h: 0 });
    errors.add(); now += HOUR; errors.add();
    expect(errors.health()).toEqual({ error_count_24h: 2, last_error_at: 1_001 * HOUR });
    now = 1_024 * HOUR; expect(errors.health()).toEqual({ error_count_24h: 1, last_error_at: 1_001 * HOUR });
    now = 1_025 * HOUR; expect(errors.health()).toEqual({ error_count_24h: 0 });
  });

  it('a mailbox that fails at every try is counted no further than a thousand', () => {
    let now = 0; const errors = createRecentErrors(() => now);
    for (let n = 0; n < 2_500; n += 1) { now += 30_000; errors.add(); }
    expect(errors.health()).toEqual({ error_count_24h: 1_000, last_error_at: now });
  });

  it('⛔ a whole sync after the last of them, the provider\'s or its own, heals them; one it cannot place in time it does not', () => {
    const none = { error_count_24h: 0 }; const early = { error_count_24h: 2, last_error_at: 50 }; const late = { error_count_24h: 1, last_error_at: 70 };
    expect(errorsHealth([none, none], 80)).toEqual({ error_count_24h: 0 });
    expect(errorsHealth([early, late], 80)).toEqual({ error_count_24h: 3, synced_since_errors: true });
    expect(errorsHealth([early, none], 60)).toEqual({ error_count_24h: 2, synced_since_errors: true });
    expect(errorsHealth([early, late], 60)).toEqual({ error_count_24h: 3 });
    expect(errorsHealth([early, late], null)).toEqual({ error_count_24h: 3 });
    expect(errorsHealth([{ error_count_24h: 7 }, early], 80)).toEqual({ error_count_24h: 9 });
  });
});
