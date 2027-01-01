import { describe, expect, it } from 'vitest';
import type { PermissionCatalogEntry } from '@recued/contracts';
import { permissionTargetWords } from '../permission-regression-panel.js';

const catalog: PermissionCatalogEntry[] = [
  { kind: 'collection', entry_key: 'data.mail', label: 'Your mail' },
  { kind: 'topic', entry_key: 'enrichment.thread_signals', label: 'Thread signals' },
  { kind: 'operation', entry_key: 'core.calendar.update', ingredient: 'calendar-update', label: 'Change a calendar event' },
  { kind: 'operation', entry_key: 'fixture.zebra.charge.list', ingredient: 'zebra', operation: 'charge.list', label: 'List charges · Zebra' },
  { kind: 'operation', entry_key: 'fixture.zebra.refund.create', ingredient: 'zebra', operation: 'refund.create', label: 'Create refund · Zebra' },
];
const operation = (ingredient: string, input = {}) => ({ kind: 'operation' as const, ingredient, input });

describe('the words of a permission test', () => {
  it('names what an example checks as the picker does', () => {
    expect(permissionTargetWords(catalog, operation('zebra', { operation: 'refund.create', args: {} }))).toBe('Create refund · Zebra');
    expect(permissionTargetWords(catalog, operation('calendar-update', { patch: {} }))).toBe('Change a calendar event');
    // An argument of that name says nothing about one of Recued's own steps.
    expect(permissionTargetWords(catalog, operation('calendar-update', { operation: 'charge.list' }))).toBe('Change a calendar event');
    expect(permissionTargetWords(catalog, { kind: 'collection', collection: 'mail' })).toBe('Your mail');
    expect(permissionTargetWords(catalog, { kind: 'topic', topic: 'thread_signals' })).toBe('Thread signals');
  });

  it('names a change by its permission', () => {
    expect(permissionTargetWords(catalog, 'fixture.zebra.charge.list')).toBe('List charges · Zebra');
  });

  it('⛔ keeps the id of what this server lists no more, and never lends it another name', () => {
    expect(permissionTargetWords(catalog, operation('zebra', { operation: 'refund.void', args: {} }))).toBe('zebra');
    expect(permissionTargetWords(catalog, operation('removed-app', { operation: 'charge.list' }))).toBe('removed-app');
    expect(permissionTargetWords(catalog, { kind: 'collection', collection: 'gone' })).toBe('data.gone');
    expect(permissionTargetWords(catalog, 'fixture.removed.charge.list')).toBe('fixture.removed.charge.list');
  });
});
