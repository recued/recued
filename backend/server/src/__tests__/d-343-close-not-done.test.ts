/** D-343 §10.48 (2026-12-11; the owner: "go ahead", to "make the evening close say what it didn't do") — a close that
 *  ends its days (the evening's, or one of days already over) takes those days' requests off the waiting list with its
 *  record (§10.47), done or not. Its last step asks for one still undone to be said, once, with why. A reply to the
 *  morning's notice about today ends no day and is not asked it: at 9:00 most of a day is not done yet. */
import { describe, expect, it } from 'vitest';
import {
  closingContinuedNote, closingDayLine, closingDayNote, closingFollowUpNote, closingToolSteps, createOpenClosings, withoutClosingNotes,
} from '../chat-closing-day.js';

const NOT_DONE = 'Say what you recorded. Then, if something they asked you to do in pending_user_statements is still not '
  + 'done and you are not doing it now, say so in one line, with the reason.]';
const quoting = (text: string): string =>
  JSON.stringify({ reply_to: { message_id: 'notice:1', role: 'notice', text }, message: 'Did the run, skipped Spanish.' });
const items = [{ title: 'Spanish lesson', ref: { collection: 'task', id: 't1' } }];
const itemsOf = async () => items;
const evening = quoting('Close the day · Sat 7 Nov\nDue · Spanish lesson\n\nReply to this with what you did.');
const morning = quoting('Your day · Sat 7 Nov\nDue · Spanish lesson');

describe('D-343 §10.48 — a close that ends its day says what was left undone', () => {
  it('asks it of the evening\'s close, its answer and the turn carrying it on after a yes', async () => {
    const open = createOpenClosings(() => 0);
    const first = await open.begin('s', evening, '2026-11-07', itemsOf);
    expect(first.line.endsWith(NOT_DONE)).toBe(true);
    // Asked what was left out, the answer closes it, with the same last step.
    open.end('s', first.closing, ['request.dissection']);
    expect((await open.begin('s', 'Leave the Spanish out.', '2026-11-07', itemsOf)).line.endsWith(NOT_DONE)).toBe(true);
    // A progress update held first: the turn after its yes carries the close on, with the same last step.
    const held = createOpenClosings(() => 0);
    const update = await held.begin('h', evening, '2026-11-07', itemsOf);
    held.end('h', update.closing, ['work.update']);
    expect((await held.begin('h', 'Approved: Change a thing you own.', '2026-11-07', itemsOf, true)).line.endsWith(NOT_DONE))
      .toBe(true);
  });
  it('asks it of a close of a day already over, and not of a reply to the morning\'s notice about today', async () => {
    const open = createOpenClosings(() => 0);
    const today = await open.begin('m', morning, '2026-11-07', itemsOf);
    expect(today.line.endsWith('Say what you recorded.]')).toBe(true);
    expect(today.line).not.toContain('still not done');
    const late = await open.begin('l', morning, '2026-11-09', itemsOf);
    expect(late.line.endsWith(NOT_DONE)).toBe(true);
    open.end('l', late.closing, ['request.dissection']);
    expect((await open.begin('l', 'That was all.', '2026-11-09', itemsOf)).line.endsWith(NOT_DONE)).toBe(true);
    expect(await closingDayLine(evening, '2026-11-07', itemsOf)).toContain(NOT_DONE);
    expect(await closingDayLine(morning, '2026-11-09', itemsOf)).toContain(NOT_DONE);
    expect(await closingDayLine(morning, '2026-11-07', itemsOf)).not.toContain('still not done');
  });
  it('is not in a close the model starts itself, nor in a note built without it', () => {
    const quote = { title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' };
    expect(closingToolSteps('2026-11-07')).not.toContain('still not done');
    for (const note of [closingDayNote(quote, items), closingFollowUpNote(quote, items), closingContinuedNote(quote, items, true)]) {
      expect(note.endsWith('Say what you recorded.]')).toBe(true);
    }
    expect(closingDayNote(quote, items, true).endsWith(NOT_DONE)).toBe(true);
    expect(closingFollowUpNote(quote, items, false, true).endsWith(NOT_DONE)).toBe(true);
    expect(closingContinuedNote(quote, items, false, [], true).endsWith(NOT_DONE)).toBe(true);
    // A record waiting for its yes has no steps: nothing to add.
    expect(closingFollowUpNote(quote, items, true, true)).not.toContain('still not done');
    // The owner's words go on the waiting list without the note, the longer one too: its sentence names that list.
    expect(withoutClosingNotes(`That's everything for today.${closingFollowUpNote(quote, items, false, true)}`))
      .toBe('That\'s everything for today.');
  });
});
