/** D-348 slices 4c, 4d — the suggestion card's rules that need no page: which of the owner's words are a change, and when
 *  Approvals reads which asks are a suggestion's. The card in the reader and Approvals are driven in a browser by
 *  `apps/webclient/e2e/arrival-suggestions.spec.ts`. */
import { describe, expect, it, vi } from 'vitest';
import { RpcError, type ArrivalSuggestion } from '@recued/contracts';

import {
  ARRIVAL_SUGGESTION_OFFER, arrivalSuggestionAutomationText, arrivalSuggestionChangesOf, arrivalSuggestionOutcomeText,
  createArrivalSuggestionAsks,
} from '../arrival-suggestions.js';

const suggestion = (id: string, ask_id: string | undefined, status: ArrivalSuggestion['status'] = 'waiting'): ArrivalSuggestion => ({
  suggestion_id: id, type: 'bill', key_value: 'Acme Power', recipe_name: 'Forward an email, as you did for bills from Acme Power',
  text: 'Prepared as you handled the last three bills from Acme Power.', email: { slug: 'work', record_id: `mail-${id}` },
  email_at: 1, settings: [], written: [], run_id: `run-${id}`, ...(ask_id !== undefined ? { ask_id } : {}), status,
  accepted_in_a_row: 0, at: 1,
});

const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe('the owner\'s words in place of the AI\'s', () => {
  const written = { written: [
    { key: 'note', label: 'Note', text: 'For January.', editable: true },
    { key: 'subject', label: 'Subject', text: 'Acme Power, January', editable: true },
    { key: 'greeting', label: 'Greeting', text: 'Hello', editable: false },
  ] };

  it('are each field changed, as typed; one put back as it was, or only spaced differently, is no change', () => {
    const typed = new Map([['note', 'For January. Paid.'], ['subject', '  Acme Power, January ']]);
    expect(arrivalSuggestionChangesOf(written, (key) => typed.get(key))).toEqual({ written: { note: 'For January. Paid.' } });
    expect(arrivalSuggestionChangesOf(written, () => undefined)).toEqual({ written: {} });
  });

  it('never take a field the card cannot change, and name the first blank one, which is never sent', () => {
    const typed = new Map([['greeting', 'Dear accountant'], ['subject', '   '], ['note', '']]);
    expect(arrivalSuggestionChangesOf(written, (key) => typed.get(key))).toEqual({ written: {}, blank: 'Note' });
  });

  it('say Never apart from any other no', () => {
    expect(arrivalSuggestionOutcomeText('declined')).toBe('You said no, so nothing was done.');
    expect(arrivalSuggestionOutcomeText('declined', 'never'))
      .toBe('Nothing was done, and Recued won’t suggest this again for these emails.');
    expect(arrivalSuggestionOutcomeText('edited', 'do_it')).toBe('You approved it with your change.');
  });
});

describe('Make it an automation (slice 4d)', () => {
  const made = (rehearsal: { saved: true; cases: number } | { saved: false; reason: string }) => ({
    suggestion_id: 's', recipe_id: 'r', trigger_id: 't', dish_id: 'd', rehearsal });

  it('says it starts switched off, that no more are suggested, and what its rehearsal holds', () => {
    expect(arrivalSuggestionAutomationText(made({ saved: true, cases: 7 }))).toBe('Made an automation, switched off: no more '
      + 'are suggested for these emails. Its rehearsal holds 7 of your past emails: see what it would have done with each, '
      + 'then switch it on there.');
    expect(arrivalSuggestionAutomationText(made({ saved: true, cases: 1 }))).toContain('holds 1 of your past email:');
    expect(arrivalSuggestionAutomationText(made({ saved: false, reason: 'No past email of this kind could be rehearsed.' })))
      .toBe('Made an automation, switched off: no more are suggested for these emails. No past email of this kind could be '
        + 'rehearsed.');
    // Read back from the server, its state unknown here: only where it is.
    expect(arrivalSuggestionAutomationText()).toBe('These emails have an automation now: rehearse it and switch it on from its page.');
    expect(ARRIVAL_SUGGESTION_OFFER).toBe('You approved the last 3 as prepared. Make it an automation: it starts switched off, '
      + 'and you see what it would have done with your past emails before you switch it on.');
  });
});

describe('Approvals: which asks are a suggestion\'s held change', () => {
  it('reads when the asks waiting change, and marks only a waiting suggestion\'s ask', async () => {
    const list = vi.fn(async () => ({ suggestions: [
      suggestion('jan', 'ask-jan'), suggestion('feb', 'ask-feb', 'accepted'), suggestion('mar', undefined),
    ] }));
    const onChange = vi.fn();
    const asks = createArrivalSuggestionAsks({ list }, onChange);
    asks.asks(['ask-jan', 'ask-other']);
    await settle();
    expect(list).toHaveBeenCalledWith({});
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(asks.of('ask-jan')?.suggestion_id).toBe('jan');
    expect([asks.of('ask-feb'), asks.of('ask-other')]).toEqual([undefined, undefined]);
    // The same asks again, in another order: nothing to read.
    asks.asks(['ask-other', 'ask-jan']);
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    // An answer read the same: nothing to paint again.
    asks.asks(['ask-jan']);
    await settle();
    expect([list.mock.calls.length, onChange.mock.calls.length]).toEqual([2, 1]);
    // None waiting: what it knew goes, without a read.
    asks.asks([]);
    await settle();
    expect([list.mock.calls.length, onChange.mock.calls.length, asks.of('ask-jan')]).toEqual([2, 2, undefined]);
  });

  it('keeps only the newest read, reads again after a failure, and stops for a server without suggestions', async () => {
    let release: (() => void) | undefined;
    const replies = [
      () => new Promise<{ suggestions: ArrivalSuggestion[] }>((resolve) => {
        release = () => resolve({ suggestions: [suggestion('old', 'ask-1')] });
      }),
      async () => ({ suggestions: [suggestion('new', 'ask-2')] }),
      async () => { throw new RpcError('internal', 'The server could not read them.', 500); },
      async () => ({ suggestions: [suggestion('again', 'ask-3')] }),
      async () => { throw new RpcError('unknown_method', 'Unknown method.', 404); },
    ];
    const list = vi.fn(async () => replies.shift()!());
    const asks = createArrivalSuggestionAsks({ list }, () => {});
    asks.asks(['ask-1']);
    asks.asks(['ask-2']);
    await settle();
    release?.();
    await settle();
    expect([asks.of('ask-1'), asks.of('ask-2')?.suggestion_id]).toEqual([undefined, 'new']);
    asks.asks(['ask-3']);
    await settle();
    asks.asks(['ask-3']);
    await settle();
    expect(asks.of('ask-3')?.suggestion_id).toBe('again');
    asks.asks(['ask-4']);
    await settle();
    asks.asks(['ask-5']);
    await settle();
    expect(list).toHaveBeenCalledTimes(5);
  });
});
