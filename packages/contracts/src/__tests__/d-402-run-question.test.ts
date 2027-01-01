/** D-402 slice F3 (§7.5) — what the question before a run says, in its order, in the owner's words. */
import { describe, expect, it } from 'vitest';

import {
  RUN_QUESTION_ALWAYS,
  RUN_QUESTION_EACH_STEP,
  RUN_QUESTION_NO,
  RUN_QUESTION_ONCE,
  gatherRunQuestions,
  runQuestionCallRows,
  runQuestionFirstBlock,
  runQuestionLine,
  runQuestionMessage,
  runQuestionOptions,
  runQuestionText,
  runQuestionTitle,
  readRunQuestionHold,
  type RunQuestion,
} from '../run-question.js';
import { callerPreapprovalCovers, readPreapprovalNested, samePreapprovalNested, type CallerPreapprovalRow } from '../trigger-preapproval.js';

const WATER: RunQuestion = {
  recipe_name: 'File the water bill', runs: 1,
  covers: [
    { label: 'Act in your browser', where: 'on water.example.com', times: { up_to: 3 } },
    { label: 'Send an email', where: 'to accounts@example.com' },
    { label: 'Write a file', where: 'to Bills/', times: { exactly: 1 } },
  ],
  still: [{ label: 'Move a file', reason: 'It deletes or can\'t always be undone.' }],
  ai: true, secrets: [], saves_files: 1, asked_by: { kind: 'owner_chat' },
};

describe('D-402 slice F3 — the question before a run', () => {
  it('asks about the recipe by its name, once or for each run of a round', () => {
    expect(runQuestionTitle(WATER)).toBe('Run “File the water bill”?');
    expect(runQuestionTitle({ ...WATER, runs: 3 })).toBe('Run “File the water bill” 3 times?');
  });

  it('says what the answer covers first, then what still asks, what the AI decides, and the rest', () => {
    expect(runQuestionText(WATER)).toBe([
      'Your chat asks to run it. Without asking, it will: act in your browser on water.example.com, up to 3 times; send an email'
        + ' to accounts@example.com; write a file to Bills/.',
      'It will still ask before: move a file.',
      'Its AI decides what it writes. What it reads goes to your AI models.',
      'Also: saves 1 downloaded file to your files.',
    ].join('\n\n'));
  });

  it('a messenger gets who asked and what the answer covers', () => {
    expect(runQuestionFirstBlock({ ...WATER, asked_by: { kind: 'ai_app', name: 'Claude Desktop' } }))
      .toBe('Claude Desktop asks to run it. Without asking, it will: act in your browser on water.example.com, up to 3 times;'
        + ' send an email to accounts@example.com; write a file to Bills/.');
  });

  it('counts only where the recipe fixes them, else the bound; secrets are asked for at their step', () => {
    expect(runQuestionLine({ label: 'Add a task', times: { exactly: 2 } })).toBe('add a task, 2 times');
    expect(runQuestionLine({ label: 'Add a task', times: { exactly: 1 } })).toBe('add a task');
    expect(runQuestionText({ ...WATER, still: [], ai: false, saves_files: 0, secrets: ['password'] }))
      .toContain('It will ask for your password at its step, unless Recued already holds it.');
  });

  it('four answers, "Always" only where the caller may hold one; ids within 23 bytes, labels within 75 characters', () => {
    expect(runQuestionOptions(true).map((option) => option.id)).toEqual([RUN_QUESTION_ONCE, RUN_QUESTION_ALWAYS, RUN_QUESTION_EACH_STEP,
      RUN_QUESTION_NO]);
    expect(runQuestionOptions(false).map((option) => option.label)).toEqual(['Yes, this time', 'Ask me at each step', 'No']);
    expect(runQuestionOptions(true, 3)[0]!.label).toBe('Yes, these times');
    for (const option of runQuestionOptions(true)) {
      expect(new TextEncoder().encode(option.id).length).toBeLessThanOrEqual(23);
      expect(option.label.length).toBeLessThanOrEqual(75);
    }
  });
});

describe('D-402 ruling 17 — a run that runs other recipes (D-232)', () => {
  const SHA_A = 'a'.repeat(64);
  const SHA_B = 'b'.repeat(64);
  const SHA_B2 = 'c'.repeat(64);

  it('names the recipes it runs before what it does without asking; and offers no "Ask me at each step" where told', () => {
    const one: RunQuestion = { ...WATER, covers: [{ label: 'Add a note' }], still: [], ai: false, saves_files: 0, runs_also: ['Add a morning note'] };
    expect(runQuestionFirstBlock(one)).toBe('Your chat asks to run it. It also runs “Add a morning note”. Without asking, it will: add a note.');
    expect(runQuestionFirstBlock({ ...one, runs_also: ['A', 'B'] })).toContain('It also runs “A” and “B”.');
    expect(runQuestionFirstBlock({ ...one, runs_also: ['A', 'B', 'C'] })).toContain('It also runs “A”, “B” and “C”.');
    expect(runQuestionFirstBlock({ ...one, runs_also: [] })).not.toContain('also runs');
    expect(runQuestionOptions(true, 1, false).map((option) => option.id)).toEqual([RUN_QUESTION_ONCE, RUN_QUESTION_ALWAYS, RUN_QUESTION_NO]);
    expect(runQuestionOptions(true).map((option) => option.id)).toContain(RUN_QUESTION_EACH_STEP);
  });

  it('a hold keeps the recipes it runs, their versions, and that each step was not offered; anything else reads as no hold', () => {
    const hold = { question: { ...WATER, runs_also: ['Add a morning note'] }, caller: { kind: 'owner_chat' }, recipe_sha256: SHA_A,
      always: true, nested: { 'add-note': SHA_B }, each_step: false };
    expect(readRunQuestionHold(JSON.parse(JSON.stringify(hold)))).toEqual(hold);
    for (const bad of [{ ...hold, nested: { 'add-note': 'not-a-sha' } }, { ...hold, nested: ['add-note'] }, { ...hold, each_step: true },
      { ...hold, question: { ...hold.question, runs_also: [7] } }]) {
      expect(readRunQuestionHold(bad), JSON.stringify(bad)).toBeUndefined();
    }
    expect(readPreapprovalNested({ 'add-note': SHA_B })).toEqual({ 'add-note': SHA_B });
    expect(readPreapprovalNested({ '': SHA_B })).toBeUndefined();
    expect(samePreapprovalNested(undefined, {})).toBe(true);
    expect(samePreapprovalNested({ 'add-note': SHA_B }, { 'add-note': SHA_B2 })).toBe(false);
  });

  it('a write of a recipe the run started is covered only by a row that names that recipe at that version', () => {
    const row: CallerPreapprovalRow = { id: 'cpa_1', caller: { kind: 'owner_chat' }, recipe_id: 'morning-routine', recipe_sha256: SHA_A,
      nested: { 'add-note': SHA_B }, uses: 0, created_at: 1 };
    const call = { caller: { kind: 'owner_chat' as const }, recipe_id: 'morning-routine', recipe_sha256: SHA_A, run_id: 'run-1' };
    expect(callerPreapprovalCovers(row, { ...call, nested: { recipe_id: 'add-note', recipe_sha256: SHA_B } })).toBe(true);
    expect(callerPreapprovalCovers(row, { ...call, nested: { recipe_id: 'add-note', recipe_sha256: SHA_B2 } })).toBe(false);
    expect(callerPreapprovalCovers(row, { ...call, nested: { recipe_id: 'other', recipe_sha256: SHA_B } })).toBe(false);
    const { nested: _nested, ...before } = row;
    expect(callerPreapprovalCovers(before, { ...call, nested: { recipe_id: 'add-note', recipe_sha256: SHA_B } })).toBe(false);
    // The outer recipe's own writes are covered as before.
    expect(callerPreapprovalCovers(before, call)).toBe(true);
  });
});

const ROWS = [
  { label: 'Subject', value: 'Your table on Friday' },
  { label: 'to', value: 'dana@example.com' },
  { label: 'Body', value: 'Hi Dana,\nsee you at 7.' },
];
const EMAIL: RunQuestion = {
  recipe_name: 'Send the email you composed', runs: 1, covers: [{ label: 'Send an email', where: 'to dana@example.com' }], still: [],
  ai: false, secrets: [], saves_files: 0, asked_by: { kind: 'ai_app', name: 'Claude' }, calls: [{ label: 'Send an email', rows: ROWS }],
};

describe('D-402 ruling 19 — "Yes, this time" is never pressed on something the question did not show', () => {
  const LINES = '- Subject: Your table on Friday\n- To: dana@example.com\n- Body: Hi Dana, see you at 7.';

  it('one call shows its rows as they are; several say which call each row is of, two alike by number', () => {
    expect(runQuestionCallRows(EMAIL)).toEqual(ROWS);
    expect(runQuestionCallRows({})).toEqual([]);
    const two = [{ label: 'Send an email', rows: [{ label: 'to', value: 'a@example.com' }] }, { label: 'Add a task', rows: [{ label: 'Title', value: 'Call A' }] }];
    expect(runQuestionCallRows({ calls: two }).map((row) => row.label)).toEqual(['Send an email · To', 'Add a task · Title']);
    expect(runQuestionCallRows({ calls: [two[0]!, two[0]!] }).map((row) => row.label)).toEqual(['Send an email (1) · To', 'Send an email (2) · To']);
  });

  it('2026-12-25 — a value no person reads stays marked: read back from the store, and among several calls', () => {
    const source = { label: 'Body, exactly as it is sent (HTML)', value: '<p>Hi Dana</p>', detail: true as const };
    const question: RunQuestion = { ...EMAIL, calls: [{ label: 'Send an email', rows: [...ROWS, source] }] };
    const hold = { question, caller: { kind: 'owner_chat' as const }, recipe_sha256: 'a'.repeat(64), always: true };
    expect(readRunQuestionHold(JSON.parse(JSON.stringify(hold)))).toEqual(hold);
    const two = runQuestionCallRows({ calls: [{ label: 'Send an email', rows: [...ROWS, source] }, { label: 'Add a task', rows: [ROWS[0]!] }] });
    expect(two.filter((row) => row.detail === true)).toEqual([{ ...source, label: 'Send an email · Body, exactly as it is sent (HTML)' }]);
  });

  it('2026-12-25 — a value no person can read stays folded, for one call and for several, and in a hold read back', () => {
    const rows = [{ label: 'saved_as', value: 'Rental book, currency' }, { label: 'key', value: 'data.shared.recipe.recued-core_rental-book.state.currency', detail: true as const }];
    expect(runQuestionCallRows({ calls: [{ label: 'Save a value', rows }] })).toEqual(rows);
    expect(runQuestionCallRows({ calls: [{ label: 'Save a value', rows }, { label: 'Add a task', rows: [{ label: 'Title', value: 'Call A' }] }] })).toEqual([
      { label: 'Save a value · Saved as', value: 'Rental book, currency' }, { label: 'Save a value · Key', value: rows[1]!.value, detail: true },
      { label: 'Add a task · Title', value: 'Call A' },
    ]);
    const stored = readRunQuestionHold(JSON.parse(JSON.stringify({ question: { ...EMAIL, calls: [{ label: 'Save a value', rows }] },
      caller: { kind: 'owner_chat' }, recipe_sha256: 'a'.repeat(64), always: true })));
    expect(stored?.question.calls).toEqual([{ label: 'Save a value', rows }]);
  });

  it('2026-12-28 — a hold keeps its calls without covers too; one that cannot be read is left out, and the hold stands', () => {
    const calls = (value: string) => [{ label: 'Save a value', rows: [{ label: 'Password', value }] }];
    const hold = { question: { ...EMAIL, calls: calls('Hidden: this looks like a secret') }, caller: { kind: 'owner_chat' as const }, recipe_sha256: 'a'.repeat(64), always: true };
    const kept = { ...hold, open_calls: calls('sesame-1') };
    expect(readRunQuestionHold(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(readRunQuestionHold({ ...hold, open_calls: [{ label: 'Save a value' }] })).toEqual(hold);
  });

  it('the app and a messenger both show them after what the answer covers, and say that "Always" goes further than this one', () => {
    const offer = { rows: LINES, always: true, each_step: true };
    const wider = '“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.';
    expect(runQuestionText(EMAIL, offer)).toBe([
      'Claude asks to run it. Without asking, it will: send an email to dana@example.com.', LINES, wider].join('\n\n'));
    expect(runQuestionMessage(EMAIL, offer)).toBe(runQuestionText(EMAIL, offer));
    expect(runQuestionText(EMAIL, { ...offer, always: false })).not.toContain('Always');
    // What it says of the rest keeps its order after them, and a messenger still leaves it to the app.
    const more: RunQuestion = { ...EMAIL, ai: true };
    expect(runQuestionText(more, offer).split('\n\n').slice(1)).toEqual([LINES, 'Its AI decides what it writes. What it reads goes to your AI models.', wider]);
    expect(runQuestionMessage(more, offer)).not.toContain('Its AI decides');
  });

  it('⛔ what is only known as it runs is said to be, with the answer that shows it first, where that is offered', () => {
    const later: RunQuestion = { ...EMAIL, calls: undefined, unseen: true };
    const how = ' To see them before each step goes ahead, choose “Ask me at each step”.';
    expect(runQuestionText(later, { each_step: true })).toContain(`\n\nThe details are only known as it runs.${how}`);
    expect(runQuestionMessage(later, { each_step: true })).toContain(`\n\nThe details are only known as it runs.${how}`);
    expect(runQuestionText({ ...EMAIL, unseen: true }, { rows: LINES, each_step: true })).toContain(`${LINES}\n\nSome details are only known as it runs.${how}`);
    // Ruling 17 — not offered where a recipe it runs would ask.
    expect(runQuestionText(later, { each_step: false })).toMatch(/The details are only known as it runs\.$/u);
    // A question held before this says nothing of it, rather than something untrue.
    expect(runQuestionText({ ...EMAIL, calls: undefined }, { each_step: true })).not.toContain('only known as it runs');
  });

  it('⛔ one question for several runs names whom every run reaches, not only the first', () => {
    const to = (address: string): RunQuestion => ({ ...EMAIL, covers: [{ label: 'Send an email', where: `to ${address}` }], calls: [{ label: 'Send an email', rows: [{ label: 'to', value: address }] }] });
    const both = gatherRunQuestions([to('a@example.com'), to('b@example.com'), to('a@example.com')]);
    expect(both.runs).toBe(3);
    expect(runQuestionText(both)).toContain('it will: send an email to a@example.com; send an email to b@example.com.');
    expect(both.calls).toBeUndefined();
    expect(gatherRunQuestions([EMAIL, { ...EMAIL, calls: undefined, unseen: true }]).unseen).toBe(true);
    expect(gatherRunQuestions([EMAIL])).toEqual(EMAIL);
  });

  it('a hold keeps them; one this version cannot read them from still holds the run, and says they are missing', () => {
    const hold = { question: { ...EMAIL, unseen: true }, caller: { kind: 'owner_chat' }, recipe_sha256: 'a'.repeat(64), always: true };
    const stored = (question: Record<string, unknown>) => readRunQuestionHold(JSON.parse(JSON.stringify({ ...hold, question: { ...hold.question, ...question } })));
    expect(stored({})?.question).toEqual({ ...EMAIL, unseen: true });
    for (const calls of ['x', [{ label: 'Send an email' }], [{ label: 'Send an email', rows: [{ label: 'To' }] }], [{ rows: ROWS }]]) {
      const read = stored({ calls, unseen: undefined });
      expect(read, JSON.stringify(calls)).toBeDefined();
      expect(read!.question.calls).toBeUndefined();
      expect(read!.question.unseen).toBe(true);
      expect(read!.question.covers).toEqual(EMAIL.covers);
    }
    expect(stored({ unseen: 'yes' })?.question.unseen).toBeUndefined();
    expect(stored({ calls: undefined, unseen: undefined })?.question.unseen, 'a hold that had none').toBeUndefined();
  });
});

describe('data the app\'s contract leaves off, which some step may need', () => {
  const OFF: RunQuestion = { ...EMAIL, switches_off: ['data.mail'] };
  const MAIL_OFF = 'Claude\'s contract has “Your mail” turned off, so a step that needs it will be refused.'
    + ' To allow it, turn it on for that contract, under Actions on the Contracts page.';

  it('is said before what goes ahead, by the switch\'s own name and where it is, in the app and in a message', () => {
    const offer = { rows: '- To: dana@example.com', always: true, each_step: true };
    for (const say of [runQuestionText, runQuestionMessage]) {
      expect(say(OFF, offer)).toContain(`${runQuestionFirstBlock(OFF)}\n\n${MAIL_OFF}\n\n- To: dana@example.com`);
      expect(say(EMAIL, offer)).not.toContain('turned off');
    }
  });

  it('names each once, and data with no name of its own by nothing it would not know', () => {
    expect(runQuestionText({ ...OFF, switches_off: ['data.mail', 'data.file'] })).toContain(
      'Claude\'s contract has “Your mail” and “Your files” turned off, so a step that needs one of them will be refused.'
      + ' To allow it, turn it on for that contract, under Actions on the Contracts page.');
    expect(runQuestionText({ ...OFF, switches_off: ['data.nothing'] })).not.toContain('turned off');
  });

  it('on the owner\'s own chat it is a switch of theirs, under Self (you)', () => {
    const own: RunQuestion = { ...OFF, asked_by: { kind: 'owner_chat' }, switches_off: ['core.storage.data-file-read'] };
    expect(runQuestionText(own)).toContain('“Read a received file” is turned off for you, so a step that needs it will be refused.'
      + ' To allow it, turn it on under Self (you) → Actions on the Contracts page.');
    expect(runQuestionText({ ...own, switches_off: ['core.storage.data-file-read', 'data.mail'] }))
      .toContain('“Read a received file” and “Your mail” are turned off for you, so a step that needs one of them will be refused.');
  });

  it('is kept by the hold, and by one question for several runs', () => {
    const hold = { question: OFF, caller: { kind: 'ai_app', contract_id: 'k-claude' }, recipe_sha256: 'a'.repeat(64), always: true };
    const stored = (switches_off: unknown) => readRunQuestionHold(JSON.parse(JSON.stringify({ ...hold, question: { ...OFF, switches_off } })))?.question;
    expect(stored(['data.mail'])).toEqual(OFF);
    for (const unreadable of ['data.mail', [7], []]) {
      expect(stored(unreadable), JSON.stringify(unreadable)).toBeDefined();
      expect(stored(unreadable)!.switches_off, JSON.stringify(unreadable)).toBeUndefined();
    }
    expect(gatherRunQuestions([OFF, OFF]).switches_off).toEqual(['data.mail']);
  });
});
