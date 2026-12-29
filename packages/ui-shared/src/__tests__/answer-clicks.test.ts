/** 2026-12-26 — one click gives a plain yes, so the second of two quick ones must not answer what the first put under the
 *  pointer: the button that asks whether it is meant, or the next approval. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Clicks = typeof import('../approval-card/answer-clicks.js');
let clicks: Clicks;

beforeEach(async () => {
  vi.resetModules();
  clicks = await import('../approval-card/answer-clicks.js');
});
afterEach(() => { vi.restoreAllMocks(); });

const mouse = (timeStamp: number, clientX = 100, clientY = 100): Event =>
  ({ detail: 1, clientX, clientY, timeStamp }) as unknown as Event;
/** Firefox gives a key press the button's own place, Chrome none. */
const key = (timeStamp: number, clientX = 0, clientY = 0): Event =>
  ({ detail: 0, clientX, clientY, timeStamp }) as unknown as Event;
const wentThrough = async (at: number, id = 'a'): Promise<void> => {
  vi.spyOn(performance, 'now').mockReturnValue(at);
  await clicks.sendAnswer(id, () => undefined);
};

describe('two clicks on one spot', () => {
  it('are one act on the same approval for half a second', () => {
    expect(clicks.answerClickCounts('a', mouse(1_000))).toBe(true);
    expect(clicks.answerClickCounts('a', mouse(1_120, 103, 98))).toBe(false);
    expect(clicks.answerClickCounts('a', mouse(1_619))).toBe(false);
    expect(clicks.answerClickCounts('a', mouse(2_119))).toBe(true);
  });

  it('are two anywhere else', () => {
    expect(clicks.answerClickCounts('a', mouse(1_000))).toBe(true);
    expect(clicks.answerClickCounts('a', mouse(1_050, 145, 100))).toBe(true);
    expect(clicks.answerClickCounts('b', mouse(1_100, 145, 145))).toBe(true);
  });

  it('are one while a key is held down, wherever the browser says it was pressed', () => {
    expect(clicks.answerClickCounts('a', key(1_000, 40, 40))).toBe(true);
    for (let at = 1_375; at < 4_000; at += 90) expect(clicks.answerClickCounts('a', key(at, 40, 300))).toBe(false);
    expect(clicks.answerClickCounts('a', key(5_000))).toBe(true);
  });

  it('are two with the keyboard on two approvals: the focus was moved there', () => {
    expect(clicks.answerClickCounts('a', key(1_000))).toBe(true);
    expect(clicks.answerClickCounts('b', key(1_050))).toBe(true);
  });

  it('count both when they come from a script, which has no place', () => {
    expect(clicks.answerClickCounts('a', undefined)).toBe(true);
    expect(clicks.answerClickCounts('a', undefined)).toBe(true);
    expect(clicks.answerClickCounts('a', { target: null } as unknown as Event)).toBe(true);
  });
});

describe('an approval that goes away without an answer given here', () => {
  const shows = (at: number, place: string, ids?: string[]): void => {
    vi.spyOn(performance, 'now').mockReturnValue(at);
    clicks.approvalsShown(place, ids);
  };

  it('holds every click for a second, since the ones below it moved up', () => {
    shows(1_000, 'bell', ['a', 'b', 'c']);
    shows(5_000, 'bell', ['b', 'c']);
    // One made just before, and given after: it was meant for what stood there then.
    expect(clicks.answerClickCounts('b', mouse(4_990))).toBe(false);
    expect(clicks.answerClickCounts('b', mouse(5_400))).toBe(false);
    expect(clicks.answerClickCounts('c', mouse(5_999, 600, 600))).toBe(false);
    // The focus stays with the approval it was on.
    expect(clicks.answerClickCounts('b', key(5_999))).toBe(true);
    expect(clicks.answerClickCounts('c', mouse(6_001, 600, 600))).toBe(true);
  });

  it('holds them as well when the owner was only asked whether it is meant, or the answer given here failed', async () => {
    shows(1_000, 'bell', ['a', 'b', 'c']);
    expect(clicks.answerClickCounts('a', mouse(4_000))).toBe(true);
    shows(9_000, 'bell', ['b', 'c']);
    // Elsewhere in the list too.
    expect(clicks.answerClickCounts('b', mouse(9_400, 100, 300))).toBe(false);
    expect(clicks.answerClickCounts('b', mouse(11_000, 100, 300))).toBe(true);
    await expect(clicks.sendAnswer('b', () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    shows(15_000, 'bell', ['c']);
    expect(clicks.answerClickCounts('c', mouse(15_400, 100, 600))).toBe(false);
  });

  it('holds only the same spot when it was answered here, from when its row goes: that can be before the server says so', () => {
    shows(1_000, 'bell', ['a', 'b', 'c']);
    expect(clicks.answerClickCounts('a', mouse(4_000))).toBe(true);
    void clicks.sendAnswer('a', () => new Promise(() => {}));
    shows(9_000, 'bell', ['b', 'c']);
    expect(clicks.answerClickCounts('b', mouse(9_400))).toBe(false);
    expect(clicks.answerClickCounts('c', mouse(9_400, 100, 300))).toBe(true);
  });

  it('holds none when one arrives, or when the list closes', async () => {
    shows(1_000, 'bell', ['a', 'b']);
    expect(clicks.answerClickCounts('a', mouse(4_000))).toBe(true);
    await wentThrough(4_050);
    shows(4_100, 'bell', ['b']);
    shows(4_200, 'bell', ['b', 'c']);
    expect(clicks.answerClickCounts('b', mouse(4_300, 100, 300))).toBe(true);
    shows(5_000, 'bell', undefined);
    shows(5_100, 'bell', ['d']);
    shows(5_200, 'approvals', ['e']);
    expect(clicks.answerClickCounts('d', mouse(5_300, 100, 500))).toBe(true);
  });
});

describe('the next approval in the same place', () => {
  it('is not answered until a second after the first answer went through', async () => {
    expect(clicks.answerClickCounts('a', mouse(1_000))).toBe(true);
    // Before the answer is through, and after it.
    expect(clicks.answerClickCounts('b', mouse(1_800))).toBe(false);
    await wentThrough(3_000);
    expect(clicks.answerClickCounts('b', mouse(3_100))).toBe(false);
    expect(clicks.answerClickCounts('b', mouse(3_999))).toBe(false);
    expect(clicks.answerClickCounts('b', mouse(4_500))).toBe(true);
  });

  it('leaves the same approval its half second, so an answer that failed is given again', () => {
    expect(clicks.answerClickCounts('a', mouse(1_000))).toBe(true);
    expect(clicks.answerClickCounts('a', mouse(1_600))).toBe(true);
  });

  it('never holds up someone who goes on at an even pace', async () => {
    const answered: string[] = [];
    let at = 1_000;
    for (const id of ['a', 'b', 'c', 'd']) {
      for (let tries = 0; tries < 2 && !answered.includes(id); tries += 1) {
        if (clicks.answerClickCounts(id, mouse(at))) { answered.push(id); await wentThrough(at + 80, id); }
        at += 700;
      }
    }
    expect(answered).toEqual(['a', 'b', 'c', 'd']);
  });

  it('is there at once for a click somewhere else', async () => {
    expect(clicks.answerClickCounts('a', mouse(1_000))).toBe(true);
    await wentThrough(1_100);
    expect(clicks.answerClickCounts('b', mouse(1_200, 100, 260))).toBe(true);
  });
});
