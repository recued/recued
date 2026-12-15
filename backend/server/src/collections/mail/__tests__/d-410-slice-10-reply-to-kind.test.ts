/** D-410 slice 10, part 1, step 1 — whom an email asks its replies to go to, stored as it arrives (§3.3): an AI
 *  automation's reply to it is a Reply only when that is its From alone, since the reply goes to the From. The headers
 *  are not kept, so the class is the only record of it; an email stored before it reads as not known. */
import { describe, expect, it } from 'vitest';
import { buildRecord, mailChangedFields, mailReplyToClass, storedReplyTo } from '../mail-collection.js';
import type { CanonicalMessage } from '../provider.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const message = (from: string, replyTo?: string): CanonicalMessage => ({
  source_id: 'm1', rfc_message_id: '<m1@shop.example>', thread_id: 'm1', subject: 'Hello', from, to: ['owner@desk.example'],
  cc: [], direction: 'inbound', folder_or_label: 'INBOX', is_read: false, is_flagged: false, has_attachments: false,
  received_at: NOW, body_text: 'Hi', ...(replyTo !== undefined ? { headers: { 'reply-to': replyTo } } : { headers: {} }),
});

describe('the Reply-To class', () => {
  it('is the From when the email names no Reply-To, or one naming only its From, however it is written', () => {
    expect(mailReplyToClass(message('Ana Ruiz <ana@shop.example>'))).toBe('v1:from');
    expect(mailReplyToClass(message('Ana Ruiz <ana@shop.example>', ''))).toBe('v1:from');
    expect(mailReplyToClass(message('Ana Ruiz <ana@shop.example>', 'ana@shop.example'))).toBe('v1:from');
    expect(mailReplyToClass(message('ana@shop.example', '"Ana" <ANA@Shop.Example>'))).toBe('v1:from');
    expect(mailReplyToClass(message('Ana <ana@shop.example>', 'Ana <ana@shop.example>, ana@shop.example'))).toBe('v1:from');
  });

  it('is someone else when it names any other address, as a contact form\'s email does', () => {
    // The site's own address sends it, and the customer is in its Reply-To.
    expect(mailReplyToClass(message('Website <forms@desk.example>', 'Bo <bo@mail.example>'))).toBe('v1:other');
    expect(mailReplyToClass(message('Ana <ana@shop.example>', 'ana@shop.example, bo@mail.example'))).toBe('v1:other');
    // A display name that holds an address reads as one more: only ever "someone else".
    expect(mailReplyToClass(message('Ana <ana@shop.example>', '"bo@mail.example" <ana@shop.example>'))).toBe('v1:other');
  });

  it('is someone else when Recued cannot read it, or the From', () => {
    expect(mailReplyToClass(message('Ana <ana@shop.example>', 'undisclosed-recipients:;'))).toBe('v1:other');
    expect(mailReplyToClass(message('', 'ana@shop.example'))).toBe('v1:other');
    expect(mailReplyToClass(message('Ana <ana@shop.example>, Bo <bo@mail.example>', 'ana@shop.example'))).toBe('v1:other');
  });

  it('reads back as stored, and as not known for an email stored before it', () => {
    expect(storedReplyTo('v1:from')).toBe('from');
    expect(storedReplyTo('v1:other')).toBe('other');
    expect(storedReplyTo(undefined)).toBe('unknown');
    expect(storedReplyTo('from')).toBe('unknown');
  });
});

describe('the stored email', () => {
  it('keeps the class, never the address', () => {
    const { record } = buildRecord(message('Website <forms@desk.example>', 'Bo <bo@mail.example>'), () => NOW);
    expect(record.hot_fields.reply_to_kind).toBe('v1:other');
    expect(JSON.stringify(record.hot_fields)).not.toContain('bo@mail.example');
    expect(buildRecord(message('Ana <ana@shop.example>'), () => NOW).record.hot_fields.reply_to_kind).toBe('v1:from');
  });

  it('is not updated by the class appearing on an email stored before it, so no trigger wakes for it', () => {
    const { record } = buildRecord(message('Ana <ana@shop.example>'), () => NOW);
    const { reply_to_kind: _added, ...before } = record.hot_fields;
    expect(mailChangedFields({ ...record, hot_fields: before }, record)).toEqual([]);
  });
});
