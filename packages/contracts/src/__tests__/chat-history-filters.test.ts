import { describe, expect, it } from 'vitest';
import {
  chatHistoryMessengerFilters, chatSessionMatchesFilters, chatMessengerNeedsAttention, DEFAULT_CHAT_HISTORY_FILTERS,
  hasChatHistoryCaseFilters, hasChatHistoryFilters, parseChatHistoryFilters,
} from '../chat-history-filters.js';
import type { ChatMessengerReceiveState, ChatMessengerSessionStatus } from '../chat-delivery.js';
import { applyPrefsPatch, DEFAULT_INSTANCE_PREFS, getPref } from '../prefs.js';

const healthy: ChatMessengerSessionStatus = { vendor: 'telegram', recipient: '42', linked: true, receive: 'active',
  delivery: { pending_count: 0, sending_count: 0, failed_count: 0, unknown_count: 0, skipped_count: 0 } };
describe('Chats filter semantics', () => {
  it('classifies structured and legacy identities independently of editable titles', () => {
    const telegram = { ...DEFAULT_CHAT_HISTORY_FILTERS, vendor: 'telegram' as const };
    expect(chatSessionMatchesFilters({ id: 'renamed-uuid', messenger: healthy }, telegram)).toBe(true);
    expect(chatSessionMatchesFilters({ id: 'messenger:telegram:42' }, telegram)).toBe(true);
    expect(chatSessionMatchesFilters({ id: 'web' }, telegram)).toBe(false);
    expect(chatSessionMatchesFilters({ id: 'web' }, { ...telegram, source: 'webclient' })).toBe(false);
  });
  it.each<ChatMessengerReceiveState>(['retrying', 'error', 'stopped', 'locked', 'invalid', 'paused', 'unknown', 'unavailable', 'connection_changed', 'not_connected', 'unlinked'])(
    'includes receive state %s even with no pending deliveries', receive => {
      expect(chatMessengerNeedsAttention({ ...healthy, receive })).toBe(true);
    },
  );
  it.each<ChatMessengerReceiveState>(['active', 'webhook', 'connecting', 'checking'])(
    'does not confuse ordinary pending delivery or %s with a failed connection', receive => {
      expect(chatMessengerNeedsAttention({ ...healthy, receive, delivery: { ...healthy.delivery!, pending_count: 4, sending_count: 1 } })).toBe(false);
    },
  );
  it('includes failed, unknown, skipped and unavailable delivery status', () => {
    for (const name of ['failed_count', 'unknown_count', 'skipped_count'] as const) {
      expect(chatMessengerNeedsAttention({ ...healthy, delivery: { ...healthy.delivery!, [name]: 1 } })).toBe(true);
    }
    expect(chatMessengerNeedsAttention({ ...healthy, delivery: null })).toBe(true);
    expect(chatMessengerNeedsAttention(healthy, true)).toBe(true);
    expect(chatSessionMatchesFilters({ id: 'web' }, { ...DEFAULT_CHAT_HISTORY_FILTERS, needs_attention: true })).toBe(false);
  });
  it('preserves legacy preference defaults and validates persisted selections', () => {
    expect(getPref({}, 'ui.chat.history.source')).toBe('all');
    expect(getPref({}, 'ui.chat.history.scope')).toBe('all');
    expect(parseChatHistoryFilters({})).toEqual(DEFAULT_CHAT_HISTORY_FILTERS);
    const prefs = applyPrefsPatch(DEFAULT_INSTANCE_PREFS, {
      'ui.chat.history.vendor': 'telegram', 'ui.chat.history.scope': 'current', 'ui.chat.history.needs_attention': true,
      'ui.chat.history.query': 'never saved', 'ui.chat.history.cursor': { ts: 42 },
    });
    expect(getPref(prefs, 'ui.chat.history.vendor')).toBe('telegram');
    expect(prefs).not.toHaveProperty('ui.chat.history.query'); expect(prefs).not.toHaveProperty('ui.chat.history.cursor');
    expect(getPref(applyPrefsPatch(prefs, { 'ui.chat.history.vendor': 'email' }), 'ui.chat.history.vendor')).toBe('telegram');
  });
});

describe('D-410 slice 4b — the Chats list by AI automation, and by what was handed over to you', () => {
  const desk = { automation_id: 'dsh_desk', handed_over: false };
  const yours = { automation_id: 'dsh_desk', handed_over: true };
  const other = { automation_id: 'dsh_sales', handed_over: true };
  const only = (filters: Partial<typeof DEFAULT_CHAT_HISTORY_FILTERS>) => ({ ...DEFAULT_CHAT_HISTORY_FILTERS, ...filters });

  it('one automation\'s cases, every automation\'s, and the ones handed over; a Chat that is no case is never one', () => {
    const chats = [{ id: 'plain' }, { id: 'a', ai_case: desk }, { id: 'b', ai_case: yours }, { id: 'c', ai_case: other }];
    const ids = (filters: Partial<typeof DEFAULT_CHAT_HISTORY_FILTERS>) =>
      chats.filter((chat) => chatSessionMatchesFilters(chat, only(filters))).map((chat) => chat.id);
    expect(ids({})).toEqual(['plain', 'a', 'b', 'c']);
    expect(ids({ automation: 'dsh_desk' })).toEqual(['a', 'b']);
    expect(ids({ automation: 'any' })).toEqual(['a', 'b', 'c']);
    expect(ids({ handed_over: true })).toEqual(['b', 'c']);
    expect(ids({ automation: 'dsh_desk', handed_over: true })).toEqual(['b']);
    // With a Messenger filter too, each must hold: no case is a Messenger chat today, so none is left.
    expect(ids({ automation: 'any', source: 'messenger' })).toEqual([]);
    expect(ids({ automation: 'any', source: 'webclient' })).toEqual(['a', 'b', 'c']);
  });

  it('reads the new fields with the old, refuses a value that is no automation, and keeps a default out of the filters', () => {
    expect(parseChatHistoryFilters({ automation: 'all', handed_over: false })).toEqual(DEFAULT_CHAT_HISTORY_FILTERS);
    expect(parseChatHistoryFilters({ automation: 'dsh_kq3x9a1b2c', handed_over: true }))
      .toEqual({ ...DEFAULT_CHAT_HISTORY_FILTERS, automation: 'dsh_kq3x9a1b2c', handed_over: true });
    expect(parseChatHistoryFilters({ automation: 'any' })).toEqual({ ...DEFAULT_CHAT_HISTORY_FILTERS, automation: 'any' });
    for (const automation of ['', 'dsh_', 'desk', 'dsh:eph:run_1', 'dsh_a b', `dsh_${'x'.repeat(121)}`, 7, null]) {
      expect(parseChatHistoryFilters({ automation })).toBeNull();
    }
    expect(parseChatHistoryFilters({ handed_over: 'yes' })).toBeNull();
    // The case filters count as filters, and the Messenger part leaves them out.
    const both = only({ vendor: 'telegram', automation: 'dsh_desk', handed_over: true });
    expect([hasChatHistoryFilters(only({ handed_over: true })), hasChatHistoryCaseFilters(only({ automation: 'any' }))]).toEqual([true, true]);
    expect(hasChatHistoryCaseFilters(DEFAULT_CHAT_HISTORY_FILTERS)).toBe(false);
    expect(chatHistoryMessengerFilters(both)).toEqual(only({ vendor: 'telegram' }));
  });

  it('remembers them per paired client: an automation as a list of at most one, handed over as a yes or no', () => {
    expect(getPref({}, 'ui.chat.history.automation')).toEqual([]);
    expect(getPref({}, 'ui.chat.history.handed_over')).toBe(false);
    const prefs = applyPrefsPatch(DEFAULT_INSTANCE_PREFS, { 'ui.chat.history.automation': ['dsh_desk'], 'ui.chat.history.handed_over': true });
    expect([getPref(prefs, 'ui.chat.history.automation'), getPref(prefs, 'ui.chat.history.handed_over')]).toEqual([['dsh_desk'], true]);
    for (const bad of [['dsh_desk', 'dsh_sales'], ['desk'], 'dsh_desk']) {
      expect(getPref(applyPrefsPatch(DEFAULT_INSTANCE_PREFS, { 'ui.chat.history.automation': bad } as never), 'ui.chat.history.automation')).toEqual([]);
    }
  });
});

