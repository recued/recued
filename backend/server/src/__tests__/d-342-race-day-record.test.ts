/** D-342 §71 (2026-12-12; the owner: "go ahead") — a record kept on another day is not one of the day being closed.
 *  Told "No run today." and then "I ran it on Sunday, finished in 2 hours 5 minutes.", the race evening's close kept the
 *  race on its Sunday and gave its own day nothing of the run, and `checkEpisodeRecord` sent it back: 10 of 10 live, two
 *  thirds of the wait for the answer. The close's step now says so, for one day's close: replayed, 9 of 10 got through
 *  (1 of 10 as it was), the race on its day 10 of 10. */
import { describe, expect, it } from 'vitest';
import { closingContinuedNote, closingDayNote, closingFollowUpNote } from '../chat-closing-day.js';

// 2026-12-23 (D-343 §10.55) — or that happened, with a second example.
const ANOTHER_DAY = 'Something they say they did, or that happened, on another day ("I ran the race on Sunday", '
  + '"I heard back from the club on Thursday") goes in that call too, with that day as its record\'s `day`.';
const items = [
  { title: 'Learn Spanish', ref: { collection: 'asset', id: 'a1' } },
  { title: 'Run a half marathon', ref: { collection: 'asset', id: 'a2' }, past_date: '2026-12-06' },
];

describe("D-342 §71 — a record of another day is not one of the day being closed", () => {
  it("says so right after the step that keeps it on its own day, with the closed day's date, in every close note", () => {
    const quote = { title: 'Close the day · Sun 13 Dec', from: '2026-12-13', to: '2026-12-13' };
    const said = `${ANOTHER_DAY} That record is not one of 2026-12-13: what they said of the item today still goes in, done or `
      + 'skipped ("no run today" is skipped), or the item goes in `left_out`.';
    for (const note of [closingDayNote(quote, items), closingFollowUpNote(quote, items), closingContinuedNote(quote, items, true)]) {
      expect(note).toContain(said);
    }
  });

  it("is not said in a close of several days, whose words were not replayed", () => {
    const quote = { title: 'Your day · Fri 11 Dec', from: '2026-12-11', to: '2026-12-13' };
    const note = closingFollowUpNote(quote, items);
    expect(note).toContain(ANOTHER_DAY);
    expect(note).not.toContain('That record is not one of');
  });
});
