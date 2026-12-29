// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12e-tenant-request-composed-shipped.test.ts so the other tests can ship.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('D-410 slice 12e, its second part — a tenant\'s email, through the composed server', () => {
  it('⛔ `recued serve` hands its records to tenants\' requests through the same function as this test\'s server', () => {
    const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
    const at = source.indexOf('composeAiAutomation({');
    expect(at).toBeGreaterThan(-1);
    // Part 3 (ruling 34) — with the owner's asks, and the pause that holds a run of the automation.
    expect(source.slice(at)).toMatch(/\n\s*\.\.\.aiAutomationTenantRequestsInputs\(\{\s*records: storage\.recordsStore, eventBus: storage\.eventBus, block: execution\.notificationBlock,\s*executeDeps: \(\) => execution\.executeDeps,\s*\}\),\n/u);
    const helper = readFileSync(fileURLToPath(new URL('./helpers/mail-facts-live-server.ts', import.meta.url)), 'utf8');
    expect(helper).toMatch(/\n\s*\.\.\.aiAutomationTenantRequestsInputs\(\{\s*records: opts\.tenantRecords \?\? storage\.recordsStore, eventBus: storage\.eventBus, block: execution\.notificationBlock,\s*executeDeps: \(\) => execution\.executeDeps,\s*\}\),\n/u);
  });
});
