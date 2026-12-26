/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — after a pursuit is added in the app, one question: a small idea in the
 *  morning and a short check-in in the evening. When it is asked, what it says before the yes, what the yes sends, and what
 *  the page says after. The page itself is `e2e/pursuit-messages.spec.ts`; what the server does, `d-343-pursuit-messages.test.ts`. */
import { describe, expect, it, vi } from 'vitest';
import type { YoursCommand, YoursCommandResult } from '@recued/contracts';
import { createPursuitMessages, pursuitMessagesOnText, pursuitMessagesWords, readPursuitMessages, type PursuitMessagesQuestion } from '../yours/pursuit-messages.js';
import type { StreamChannel } from '../today/stream-panel.js';

const APP: StreamChannel = { channel: 'in_app', label: 'The app' };
const TELEGRAM: StreamChannel = { channel: 'telegram', label: 'Telegram' };
const SLACK: StreamChannel = { channel: 'slack', label: 'Slack' };
const OFFER = { morning: '08:00', evening: '21:00', time_zone: 'Europe/Madrid' };
const question = (places: StreamChannel[], patch: Partial<PursuitMessagesQuestion> = {}): PursuitMessagesQuestion => ({ ...OFFER, places, ...patch });

const calls = (options: { ready?: boolean | Error; places?: StreamChannel[] | Error; answer?: Partial<YoursCommandResult> } = {}) => {
  const sent: YoursCommand[] = [];
  const settle = <T,>(value: T | Error): Promise<T> => value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  const messages = createPursuitMessages({
    aiReady: () => settle(options.ready ?? true), places: () => settle(options.places ?? [SLACK, TELEGRAM, APP]),
    change: vi.fn(async input => { sent.push(input); return { message: '', ...(options.answer ?? { pursuit_messages: OFFER }) }; }) });
  return { messages, sent };
};

describe('D-343 §10.65 — when the page asks', () => {
  it('asks what the server offers for the new pursuit, with the places set up', async () => {
    const { messages, sent } = calls();
    expect(await messages.ask('piano')).toEqual({ ...OFFER, places: [SLACK, TELEGRAM, APP] });
    expect(sent).toEqual([{ action: 'pursuit_messages.offer', id: 'piano' }]);
  });
  it('asks nothing the server has nothing to ask about', async () => {
    expect(await calls({ answer: {} }).messages.ask('piano')).toBeUndefined();
  });
  // The server asks about one pursuit, ever: a question that cannot be answered now must not be the one.
  it.each<[string, Parameters<typeof calls>[0]]>([['no AI set up, which an idea and a reply both need', { ready: false }], ['no place to send to', { places: [] }]])(
    'with %s, asks nothing and leaves the server its one question', async (_what, options) => {
      const { messages, sent } = calls(options);
      expect(await messages.ask('piano')).toBeUndefined();
      expect(sent).toEqual([]);
    });
  it.each<[string, Parameters<typeof calls>[0]]>([['whether AI is set up', { ready: new Error('offline') }], ['the places', { places: new Error('offline') }]])(
    'not knowing %s, leaves the server its one question', async (_what, options) => {
      const { messages, sent } = calls(options);
      await expect(messages.ask('piano')).rejects.toThrow('offline');
      expect(sent).toEqual([]);
    });
});

describe('D-343 §10.65 — what it says before the yes, and what the yes sends', () => {
  it('of several places picks none, and says what goes there', () => {
    const several = question([SLACK, TELEGRAM, APP]);
    expect(pursuitMessagesWords(several, 'Europe/Madrid')).toEqual({
      where: 'Both show your whole day, so pick a place only you can read. Your morning note about what’s due will go there too, and nowhere else.' });
    expect(readPursuitMessages(several, { morning: '08:00', evening: '21:00', channel: '' })).toEqual({ field: 'place', message: 'Choose where to send them.' });
    // Nor one that is not among them.
    expect(readPursuitMessages(several, { morning: '08:00', evening: '21:00', channel: 'email' })).toEqual({ field: 'place', message: 'Choose where to send them.' });
    expect(readPursuitMessages(several, { morning: '07:15', evening: '20:00', channel: 'telegram' })).toEqual({ morning: '07:15', evening: '20:00', place: TELEGRAM });
  });
  it('names the only place there is, which the yes then sends to', () => {
    expect(pursuitMessagesWords(question([APP]), 'Europe/Madrid').where).toBe('You’ll see both here in the app.');
    expect(pursuitMessagesWords(question([TELEGRAM]), 'Europe/Madrid').where).toBe('Both go to Telegram, and show your whole day.');
    expect(readPursuitMessages(question([APP]), { morning: '08:00', evening: '21:00', channel: '' })).toEqual({ morning: '08:00', evening: '21:00', place: APP });
  });
  it('wants both times', () => {
    expect(readPursuitMessages(question([APP]), { morning: '', evening: '21:00', channel: '' })).toEqual({ field: 'morning', message: 'Pick a time.' });
    expect(readPursuitMessages(question([APP]), { morning: '08:00', evening: '', channel: '' })).toEqual({ field: 'evening', message: 'Pick a time.' });
  });
  it('says whose clock the times are on only when it is not this device\'s', () => {
    expect(pursuitMessagesWords(question([APP]), 'America/New_York').clock).toBe('Times are on your server’s clock (Europe/Madrid).');
    expect(pursuitMessagesWords(question([APP]), 'Europe/Madrid')).not.toHaveProperty('clock');
  });
  it('sends the times and the one place, for that pursuit', async () => {
    const { messages, sent } = calls({ answer: { pursuit_messages: { ...OFFER, morning_at: 1, evening_at: 2 } } });
    expect(await messages.turnOn('piano', { morning: '07:15', evening: '20:00', place: TELEGRAM })).toEqual({ ...OFFER, morning_at: 1, evening_at: 2 });
    expect(sent).toEqual([{ action: 'pursuit_messages.turn_on', id: 'piano', morning: '07:15', evening: '20:00', channel: 'telegram' }]);
  });
});

describe('D-343 §10.65 — what the page says after the yes', () => {
  const now = Date.parse('2026-12-24T10:00:00+01:00');
  const on = { ...OFFER, morning_at: Date.parse('2026-12-25T08:00:00+01:00'), evening_at: Date.parse('2026-12-24T21:00:00+01:00') };
  it('says where both go, when each next goes on the server\'s clock, and where to change them', () => {
    expect(pursuitMessagesOnText(on, TELEGRAM, now, 'en-GB')).toBe('Both are on, sent to Telegram. Next: the check-in, Thu 24 Dec, 21:00, then '
      + 'the morning message, Fri 25 Dec, 08:00. You can change or stop them in Today, under Daily stream.');
    // Turned on at night, the morning comes first.
    const late = { ...on, evening_at: Date.parse('2026-12-25T21:00:00+01:00') };
    expect(pursuitMessagesOnText(late, TELEGRAM, now, 'en-GB')).toContain('Next: the morning message, Fri 25 Dec, 08:00, then the check-in, Fri 25 Dec, 21:00.');
    expect(pursuitMessagesOnText(on, APP, now, 'en-GB')).toMatch(/^Both are on, here in the app\. Next: /u);
  });
  it('names no time it does not know', () => {
    expect(pursuitMessagesOnText(OFFER, APP, now, 'en-GB')).toBe('Both are on, here in the app. You can change or stop them in Today, under Daily stream.');
    const { morning_at: _none, ...evening } = on;
    expect(pursuitMessagesOnText(evening, APP, now, 'en-GB')).toContain(' Next: the check-in, Thu 24 Dec, 21:00. You can');
  });
});
