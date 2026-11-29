/** D-408 slice 3 — a commitment's, booking's or project's "Chat about this" reads "Continue in Chat" once its Chat
 *  has history (`chat.continues`, from `record_chat.status`), as an email's does. A check in flight still says so. */
import { describe, expect, it } from 'vitest';
import type { Booking, Commitment } from '@recued/contracts';
import { renderCommitmentReader } from '../work-entity-page/commitment-reader.js';
import { renderBookingDetail } from '../work-entity-page/booking-detail.js';
import { renderProjectCommunication, type ProjectCommunicationView } from '../work-entity-page/project-communication.js';

const commitment: Commitment = { id: 'promise-1', source_id: 'recued.commitment', statement: 'Send the proposal', direction: 'outbound',
  promised_at: 100, lifecycle_state: 'pending', due_status: 'no_deadline', expiry_policy: 'indefinite', derivation: 'user_declared',
  state_changed_at: 100, lifecycle_changed_at: 100, due_status_changed_at: 100, created_at: 100, updated_at: 100, last_seen_at: 100,
  sync_state: 'live', conflict_policy: 'recued_wins', blocks_task_ids: [], blocks_project_ids: [] };
const booking: Booking = { id: 'booking-1', source_id: 'recued.booking', title: 'Consultation', lifecycle_state: 'confirmed',
  state_changed_at: 100, created_at: 100, updated_at: 100, last_seen_at: 100, sync_state: 'live', conflict_policy: 'recued_wins' } as Booking;
const button = (html: string, action: string): string => html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>([^<]*)</button>`, 'u'))?.[1] ?? '(none)';

describe('a record\'s Chat button names a Chat that already has a conversation', () => {
  const commitmentLabel = (chat: { available: boolean; busy?: boolean; continues?: boolean }) => button(renderCommitmentReader(
    { entity: commitment, mode: 'read', can_edit: false, counterparty_label: 'No contact linked', chat },
    { source_label: 'Recued', can_fulfill: false, can_cancel: false }), 'chat-about-commitment');
  const bookingLabel = (chat: { available: boolean; busy?: boolean; continues?: boolean }) =>
    button(renderBookingDetail({ booking, chat }), 'chat-about-booking');
  const projectView = (chat: ProjectCommunicationView['chat']): ProjectCommunicationView =>
    ({ mail_available: false, chat, busy: false, chooser: false, phase: 'idle', selected: '', choices: [] });
  const projectLabel = (chat: ProjectCommunicationView['chat']) => button(renderProjectCommunication(projectView(chat)), 'project-communication-chat');

  it('a commitment', () => {
    expect(commitmentLabel({ available: true })).toBe('Chat about this');
    expect(commitmentLabel({ available: true, continues: false })).toBe('Chat about this');
    expect(commitmentLabel({ available: true, continues: true })).toBe('Continue in Chat');
    expect(commitmentLabel({ available: true, continues: true, busy: true })).toBe('Checking commitment…');
    expect(commitmentLabel({ available: false, continues: true })).toBe('(none)');
  });

  it('a booking', () => {
    expect(bookingLabel({ available: true })).toBe('Chat about this');
    expect(bookingLabel({ available: true, continues: true })).toBe('Continue in Chat');
    expect(bookingLabel({ available: true, continues: true, busy: true })).toBe('Checking booking…');
    expect(bookingLabel({ available: false, continues: true })).toBe('(none)');
  });

  it('a project, whose button otherwise says "Chat about project"', () => {
    expect(projectLabel({ available: true })).toBe('Chat about project');
    expect(projectLabel({ available: true, continues: true })).toBe('Continue in Chat');
    expect(projectLabel({ available: true, continues: true, busy: true })).toBe('Checking project…');
    expect(projectLabel({ available: false, continues: true })).toBe('(none)');
  });
});
