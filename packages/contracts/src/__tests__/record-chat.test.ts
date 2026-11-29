import { describe, expect, it } from 'vitest';
import { recordChatIdentity, recordChatRefOf } from '../record-chat.js';

describe('D-408 slice 3 — the record a Chat is kept for', () => {
  it('reads each kind, and one record always gives one identity', () => {
    expect(recordChatRefOf({ kind: 'contact', id: 'c-1' })).toEqual({ kind: 'contact', id: 'c-1' });
    expect(recordChatRefOf({ kind: 'calendar_event', slug: 'work', record_id: 'e-1', incarnation: 'v1' }))
      .toEqual({ kind: 'calendar_event', slug: 'work', record_id: 'e-1', incarnation: 'v1' });
    for (const kind of ['project', 'booking', 'commitment'] as const) expect(recordChatRefOf({ kind, id: 'x' })).toEqual({ kind, id: 'x' });
    expect(recordChatIdentity({ kind: 'calendar_event', slug: 'work', record_id: 'e-1' })).toBe('["calendar_event","work","e-1",null]');
    expect(recordChatIdentity({ kind: 'project', id: 'x' })).not.toBe(recordChatIdentity({ kind: 'booking', id: 'x' }));
  });

  it('refuses anything else', () => {
    for (const bad of [null, [], {}, { kind: 'task', id: 't' }, { kind: 'contact' }, { kind: 'contact', id: ' ' },
      { kind: 'contact', id: 'a\u0000b' }, { kind: 'contact', id: 'x'.repeat(2049) }, { kind: 'calendar_event', slug: 'work' },
      { kind: 'calendar_event', slug: 'work', record_id: 'e', incarnation: '' }]) {
      expect(recordChatRefOf(bad)).toBeNull();
    }
  });
});
