/** D-420 §10 — the words of "Always, for this recipe" given ahead of a run: a contract's page, and the question after an
 *  update as the owner reads it in the app and, cut to the room there is, in a messenger. */
import { describe, expect, it } from 'vitest';

import {
  approvalAheadDoes, approvalAheadNotes, approvalsAheadBar, peopleSaid, updateApprovalsOptions, updateApprovalsText, updateApprovalsTitle,
  type UpdatedApproval,
} from '../approval-ahead.js';
import type { RunQuestion } from '../run-question.js';

const question = (recipe_name: string, more: Partial<RunQuestion> = {}): RunQuestion => ({
  recipe_name, runs: 1, covers: [{ label: 'Change a car’s visit' }, { label: 'Write down who did it' }], still: [], ai: false, secrets: [], saves_files: 0,
  asked_by: { kind: 'ai_app', name: 'Anna' }, ...more,
});
const updated = (name: string, who: string[], added: string[] = [], more: Partial<RunQuestion> = {}): UpdatedApproval => ({ question: question(name, more), who, added });
const ahead = (name: string) => ({ recipe_id: name, question: question(name), review_id: 'r' });

describe('on a contract’s page', () => {
  it('counts the recipes that ask, and names a single one', () => {
    expect(approvalsAheadBar('Anna', [ahead('Move a car')])).toBe('“Move a car” asks you the first time Anna runs it.');
    expect(approvalsAheadBar('Anna', [ahead('Move a car'), ahead('Save a check')])).toBe('2 recipes ask you the first time Anna runs them.');
  });

  it('says what a recipe does as one sentence, and what else its question would have said', () => {
    expect(approvalAheadDoes(question('Move a car'))).toBe('Change a car’s visit; write down who did it.');
    expect(approvalAheadNotes(question('Move a car'))).toEqual([]);
    expect(approvalAheadNotes(question('Close the month', {
      runs_also: ['Send the reminders', 'File the bills'], still: [{ label: 'Delete a draft', reason: 'It deletes or can\'t always be undone.' }],
      secrets: ['password', 'sign-in code'], ai: true, saves_files: 2,
    }))).toEqual([
      'It also runs “Send the reminders” and “File the bills”.',
      'It still asks you before: delete a draft.',
      'It asks for your password and sign-in code at its step, unless Recued already holds it.',
      'Its AI decides what it writes. What it reads goes to your AI models.',
      'It saves 2 downloaded files to your files.',
    ]);
  });
});

describe('a switch that is off', () => {
  it('is named, with where to turn it on: a yes does not', () => {
    expect(approvalAheadNotes(question('Email the quotation', { switches_off: ['data.mail'] })))
      .toEqual(['“Your mail” is off for this contract, so a step that needs it is refused. Turn it on under the recipe.']);
    expect(approvalAheadNotes(question('Email the quotation', { switches_off: ['data.mail', 'data.file'] }))[0])
      .toBe('“Your mail” and “Your files” are off for this contract, so a step that needs one of them is refused. Turn it on under the recipe.');
  });
});

describe('the question after an update', () => {
  it('names up to three people, then two and how many more', () => {
    expect(peopleSaid(['Anna'])).toBe('Anna');
    expect(peopleSaid(['Anna', 'Ben'])).toBe('Anna and Ben');
    expect(peopleSaid(['Anna', 'Ben', 'Carla'])).toBe('Anna, Ben and Carla');
    expect(peopleSaid(['Anna', 'Ben', 'Carla', 'Dan', 'Eva'])).toBe('Anna, Ben and 3 others');
  });

  it('is about everyone and every recipe at once, and says who runs which only where it differs', () => {
    const five = ['Anna', 'Ben', 'Carla', 'Dan', 'Eva'];
    const alike = [updated('Move a car', five), updated('Save a check', five, ['write down who did it'])];
    expect(updateApprovalsTitle(['Car Shop'], alike)).toBe('The Car Shop update changes 2 recipes that run without asking you');
    expect(updateApprovalsText(['Car Shop'], alike)).toBe('Anna, Ben and 3 others run these 2 recipes without asking you. The Car Shop update changes them.\n\n'
      + '- Save a check: Change a car’s visit; write down who did it. New in this update: write down who did it.\n'
      + '- Move a car: Change a car’s visit; write down who did it.\n\n'
      + 'Until you answer, each of them waits for you the next time somebody runs it.');
    expect(updateApprovalsText(['Car Shop'], [updated('Move a car', ['Anna', 'Ben']), updated('Save a check', ['Ben'])])).toContain('- Save a check (Ben): ');
    expect(updateApprovalsTitle(['Car Shop', 'Shop App'], alike)).toBe('The Car Shop and Shop App updates change 2 recipes that run without asking you');
  });

  it('names whoever runs the most of them first, since the others are only counted', () => {
    const recipes = [updated('Answer a quotation', ['Page']), updated('Move a car', ['Ben', 'Anna']), updated('Save a check', ['Dan', 'Anna', 'Ben']), updated('Send the quotation', ['Anna'])];
    expect(updateApprovalsText(['Car Shop'], recipes)).toMatch(/^Anna, Ben and 2 others run these 4 recipes without asking you\./u);
  });

  it('is in the singular for one person and one recipe', () => {
    const one = [updated('Move a car', ['Anna'])];
    expect(updateApprovalsTitle(['Car Shop'], one)).toBe('The Car Shop update changes “Move a car”');
    expect(updateApprovalsText(['Car Shop'], one)).toBe('Anna runs “Move a car” without asking you. The Car Shop update changes it.\n\n'
      + '- It does this: Change a car’s visit; write down who did it.\n\nUntil you answer, it waits for you the next time somebody runs it.');
    expect(updateApprovalsOptions(1).map((option) => option.label)).toEqual(['Keep letting it run', 'Ask me again']);
    expect(updateApprovalsOptions(2).map((option) => option.label)).toEqual(['Keep letting them run', 'Ask me again']);
  });

  it('⛔ keeps to a messenger’s room, with what is new kept longest and the rest counted, never cut mid-line', () => {
    const many = [...Array.from({ length: 30 }, (_, i) => updated(`Recipe ${i}`, ['Anna'])), updated('Email the driver', ['Anna'], ['send an email'])];
    const text = updateApprovalsText(['Car Shop'], many, 600);
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text.split('\n')[2]).toBe('- Email the driver: Change a car’s visit; write down who did it. New in this update: send an email.');
    expect(text).toMatch(/\n\nAnd \d+ more: read what they do in Recued\.\n\nUntil you answer/u);
    const shown = text.split('\n').filter((line) => line.startsWith('- '));
    expect(shown.length + Number(/And (\d+) more/u.exec(text)![1])).toBe(31);
    // No room for even one: it says how to read them.
    expect(updateApprovalsText(['Car Shop'], many, 300)).toContain('Read what they do in Recued.');
  });
});
