// This file ships in the public tree, which carries no Marketplace packs or recipes. A test that reads one
// from `community/` goes in automation-capability-shipped.test.ts, which the public export leaves out.
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { checkCapability } from '../ai-automation/check-capability.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { checksIndependently, local, now, selected, zone } from './fixtures/automation-capability.js';

describe('Automation v3 · review eligibility has no effects', () => {
  it('checks the exact owner selection without optional packs or grants from the request', () => {
    const db = new Database(':memory:');
    try {
      ensureWorkEntitySchema(db);
      const work = createWorkEntityStore(db);
      work.registerSource({ id: local, top_tier_kind: 'task', source_kind: 'builtin',
        registered_at: now, write_capable: true, source_label: 'Recued' });
      const ids = ['Quote', 'Samples', 'Room', 'Unrelated'].map(title => work.writeTask({ title, source_id: local }, now).id);
      const deps = { work, zone, mayRead: () => true };
      const changes = () => db.prepare("SELECT total_changes()").pluck().get();
      const before = changes();
      const result = checkCapability(deps, selected(ids.slice(0, 3)), now);
      expect(result).toMatchObject({ verdict: 'ready_for_review', coverage: 'selected',
        destination: 'today', effects: ['read_tasks', 'private_result'],
        tasks: [{ title: 'Quote' }, { title: 'Samples' }, { title: 'Room' }] });
      expect(checkCapability(deps, selected([ids[0]!, ids[0]!]), now).verdict).toBe('needs_choice');
      expect(checkCapability({ ...deps, mayRead: () => false }, selected(ids), now)).toMatchObject({ reason: 'permission' });
      expect(changes()).toBe(before);
    } finally { db.close(); }
  });

  it('recued checks completion, reopening, staleness, deletion and loss of access independently', () => {
    checksIndependently('recued', null);
  });
});
