/** Where the transcript sits after a re-render.
 *
 *  The route rebuilds wholesale on every broadcast — including every streamed
 *  token — so the scroller is a fresh element each time and starts at zero.
 *  Restoring it is not one behaviour but two, and the whole point of this file
 *  is that they must not be collapsed: hold the offset for someone reading
 *  back, follow the bottom for someone watching an answer arrive.
 */

import { describe, expect, it } from 'vitest';

import {
  nextThreadScrollTop,
  STICK_TO_BOTTOM_TOLERANCE_PX,
} from '../chat/bootstrap-chat-route.js';
import { placeWaitingCard } from '../chat/transcript-position.js';

const at = (scrollTop: number, scrollHeight = 1000, clientHeight = 400) => ({
  scrollTop,
  scrollHeight,
  clientHeight,
});

describe('nextThreadScrollTop', () => {
  it('follows the bottom while an answer grows', () => {
    // Pinned to the bottom (1000 - 600 - 400 === 0), and the answer added 200px.
    expect(nextThreadScrollTop(at(600), 1200, 400)).toBe(800);
  });

  it('holds the exact offset for someone reading back through history', () => {
    // ⛔ THE REGRESSION THIS EXISTS FOR: without it every streamed token
    // yanked the reader to wherever a fresh element starts.
    expect(nextThreadScrollTop(at(120), 1200, 400)).toBe(120);
  });

  it('treats near-bottom as bottom, because exact bottom is rare', () => {
    // Sub-pixel layout and zoom leave a scroller a few px short; an equality
    // test would read this as browsing and strand the reader mid-answer.
    const nearly = at(600 - (STICK_TO_BOTTOM_TOLERANCE_PX - 1));
    expect(nextThreadScrollTop(nearly, 1200, 400)).toBe(800);
  });

  it('does not steal the view back from someone just past the tolerance', () => {
    const away = at(600 - (STICK_TO_BOTTOM_TOLERANCE_PX + 1));
    expect(nextThreadScrollTop(away, 1200, 400)).toBe(575);
  });

  it('clamps a restored offset that the shrunken content can no longer reach', () => {
    // Content SHRINKS between renders — a plan card resolving, an activity
    // drawer closing. Restoring past the new end lands at the bottom while
    // claiming to have preserved the position.
    expect(nextThreadScrollTop(at(900, 2000, 400), 600, 400)).toBe(200);
  });

  it('returns zero when the content no longer overflows at all', () => {
    expect(nextThreadScrollTop(at(300, 1000, 400), 200, 400)).toBe(0);
  });
});

/** D-433 — on a phone, an approval that is taller than the view. */
describe('placeWaitingCard', () => {
  interface Row { height: number; card?: { id: string; status: 'proposed' | 'approved'; lines: number } }
  /** A conversation 400 px high, of rows with heights of their own, scrolled to its end. */
  const conversation = (...rows: Row[]) => {
    const tall = (count = rows.length) => rows.slice(0, count).reduce((sum, row) => sum + row.height, 0);
    let top = 0;
    const scroller = {
      clientHeight: 400,
      get scrollHeight() { return Math.max(400, tall()); },
      get scrollTop() { return top; },
      set scrollTop(value: number) { top = Math.min(Math.max(0, value), scroller.scrollHeight - 400); },
      getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
      querySelectorAll: () => rows.flatMap((row, i) => row.card === undefined ? [] : [{
        getAttribute: (name: string) => name === 'data-status' ? row.card!.status : row.card!.id,
        querySelectorAll: () => ({ length: row.card!.lines }),
        getBoundingClientRect: () => ({ top: 100 + tall(i) - top, bottom: 100 + tall(i + 1) - top }),
      }]),
    };
    scroller.scrollTop = Infinity;
    return { rows, scroller, place: (seen: Parameters<typeof placeWaitingCard>[1] = null) =>
      placeWaitingCard(scroller as unknown as HTMLElement, seen) };
  };
  const waiting = (height: number, lines = 5): Row => ({ height, card: { id: 'p1', status: 'proposed', lines } });

  it('shows one that arrives from its top, and keeps it there while the reader does not move', () => {
    const c = conversation({ height: 300 }, waiting(600));
    const seen = c.place();
    expect(c.scroller.scrollTop).toBe(300);
    c.rows[0]!.height = 350; // the message above it grew
    const again = c.place(seen);
    expect(c.scroller.scrollTop).toBe(350);
    c.scroller.scrollTop = 420;
    c.rows[0]!.height = 380;
    c.place(again);
    expect(c.scroller.scrollTop).toBe(420);
  });

  it('leaves one that fits at the end, and a reader who is further up where they are', () => {
    const fits = conversation({ height: 600 }, waiting(300));
    fits.place();
    expect(fits.scroller.scrollTop).toBe(500);
    const above = conversation({ height: 900 }, waiting(600));
    above.scroller.scrollTop = 100;
    above.place();
    expect(above.scroller.scrollTop).toBe(100);
  });

  it('shows its top again when it gains a line, not when it is only painted again', () => {
    const c = conversation({ height: 300 }, waiting(600));
    const seen = c.place();
    c.scroller.scrollTop = Infinity;
    const read = c.place(seen);
    expect(c.scroller.scrollTop).toBe(500);
    c.rows[1] = waiting(700, 6);
    c.scroller.scrollTop = Infinity;
    c.place(read);
    expect(c.scroller.scrollTop).toBe(300);
  });

  it('follows the conversation again once it is answered', () => {
    const c = conversation({ height: 300 }, waiting(600));
    const seen = c.place();
    c.rows[1] = { height: 500, card: { id: 'p1', status: 'approved', lines: 5 } };
    c.rows.push({ height: 200 });
    expect(c.place(seen)).toBeNull();
    expect(c.scroller.scrollTop).toBe(600);
  });

  it('does not pull a reader who left it, or who had more to read below it', () => {
    const left = conversation({ height: 900 }, waiting(600));
    const seen = left.place();
    left.scroller.scrollTop = 0;
    left.rows[1]!.card!.status = 'approved';
    left.place(seen);
    expect(left.scroller.scrollTop).toBe(0);
    const more = conversation({ height: 300 }, waiting(600), { height: 200 });
    more.scroller.scrollTop = 300;
    const before = more.place();
    more.rows[1]!.card!.status = 'approved';
    more.place(before);
    expect(more.scroller.scrollTop).toBe(300);
  });
});
