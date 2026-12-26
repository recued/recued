/** D-426 § 4 — exercise a full waiting room without opening a socket. */
import { describe, expect, it } from 'vitest';
import { createProgramLimits, visitorAddress, type Admission } from '../reception-program-limits.js';

const admit = (decision: Admission) => {
  if (!('release' in decision)) throw Error('expected admission');
  return decision.release;
};

const wait = (decision: Admission) => {
  if (!('leaveWait' in decision)) throw Error('expected a waiting place');
  return decision.leaveWait;
};

describe('the ceiling of a Reception word', () => {
  it('takes a whole waiting room from one address, including streams from before the reload', () => {
    let now = 0;
    const enter = createProgramLimits({ now: () => now });
    const old = Array.from({ length: 300 }, () => admit(enter('queue', 'office')));
    now = 1000;
    // 300 browsers each opening at most six files at once, then a new stream.
    for (const files of [6, 6, 3]) {
      const done = Array.from({ length: 300 * files }, () => admit(enter('queue', 'office')));
      for (const release of done) release();
    }
    for (let n = 0; n < 300; n++) admit(enter('queue', 'office'));
    for (const release of old) release();
    expect(enter('queue', 'office', true)).toMatchObject({ refused: 'address_rate' });
    for (let n = 0; n < 15 + 8; n++) admit(enter('shop', 'office'))();
  });

  it('reserves places for other addresses and caps waiting separately, even during a long stream', () => {
    let now = 0;
    const enter = createProgramLimits({ now: () => now });
    const active = Array.from({ length: 2400 }, () => admit(enter('queue', 'a')));
    now += 120_000;
    expect(enter('queue', 'a', true)).toEqual({ refused: 'address_concurrent', log: true });
    for (let n = 0; n < 600; n++) admit(enter('queue', 'b'));
    const leave = Array.from({ length: 3000 }, () => wait(enter('queue', 'c')));
    expect(enter('queue', 'c')).toEqual({ refused: 'waiting', log: false });
    leave[0]!();
    leave[0]!();
    wait(enter('queue', 'c'));
    expect(enter('queue', 'c')).toMatchObject({ refused: 'waiting' });
    expect(enter('queue', 'c', true)).toMatchObject({ refused: 'word_concurrent' });
    active[0]!();
    active[0]!();
    admit(enter('queue', 'c', true));
    expect(enter('queue', 'c', true)).toMatchObject({ refused: 'word_concurrent' });
  });

  it('spends neither budget on a wait or refusal, refills both continuously and never refunds starts', () => {
    let now = 0;
    const enter = createProgramLimits({ now: () => now });
    const finish = (n: number, address: string) => {
      for (let i = 0; i < n; i++) admit(enter('shop', address))();
    };
    finish(4800, 'a');
    wait(enter('shop', 'a'))();
    expect(enter('shop', 'a', true)).toMatchObject({ refused: 'address_rate' });
    finish(1200, 'b');
    expect(enter('shop', 'c', true)).toMatchObject({ refused: 'word_rate' });
    now = 10;
    finish(3, 'a');
    expect(enter('shop', 'a', true)).toMatchObject({ refused: 'address_rate' });
    finish(1, 'c');
    expect(enter('shop', 'c', true)).toMatchObject({ refused: 'word_rate' });
    now = 1010;
    finish(300, 'a');
    finish(100, 'b');
    expect(enter('shop', 'b', true)).toMatchObject({ refused: 'word_rate' });
    now += 16_000;
    finish(4800, 'a');
    expect(enter('shop', 'a', true)).toMatchObject({ refused: 'address_rate' });
  });

  it('caps a rested path at 6,000 starts even after 50 seconds of refill', () => {
    let now = 0;
    const enter = createProgramLimits({ now: () => now });
    admit(enter('shop', 'a'))();
    now = 50_000;
    // Share the burst so neither address reaches its own ceiling.
    for (let i = 0; i < 3000; i++) {
      admit(enter('shop', 'a'))();
      admit(enter('shop', 'b'))();
    }
    expect(enter('shop', 'c', true)).toMatchObject({ refused: 'word_rate' });
  });

  it('logs the first refusal per word and waits for a full quiet minute since the last refusal', () => {
    let now = 0;
    const enter = createProgramLimits({ now: () => now, word: { concurrent: 1, perSecond: 1, burst: 1 } });
    for (const word of ['shop', 'queue']) {
      admit(enter(word, 'a'));
      wait(enter(word, 'a'))();
      expect(enter(word, 'a', true)).toEqual({ refused: 'word_concurrent', log: true });
    }
    for (now of [59_999, 119_998]) expect(enter('shop', 'b', true)).toMatchObject({ log: false });
    now = 179_998;
    expect(enter('shop', 'b', true)).toMatchObject({ log: true });
  });

  it('takes the last hop only from a local proxy, and groups native IPv6 addresses by network', () => {
    const ip = '203.0.113.7';
    expect(visitorAddress(ip, '192.0.2.1')).toBe(ip);
    expect(visitorAddress('::ffff:203.0.113.7', '192.0.2.1')).toBe(ip);
    expect(visitorAddress('127.0.0.1', '192.0.2.1, 203.0.113.7')).toBe(ip);
    expect(visitorAddress('::1', '[::FFFF:cb00:7107]:3000')).toBe(ip);
    expect(visitorAddress('127.0.0.1', '192.0.2.1, bad')).toBe('127.0.0.1');
    const group = visitorAddress('2001:db8::1');
    expect(visitorAddress('::ffff:127.0.0.1', '2001:0DB8:0:0:1:2:3:4')).toBe(group);
    expect(visitorAddress('2001:db8:0:1::1')).not.toBe(group);
    expect(visitorAddress('2001:db8::1:2:3:4:5')).toBe(visitorAddress('2001:db8:0:1::a'));
  });
});
