/** D-419 §5.8 — whose names stand in a goal's question for the web. What becomes of such a question is in `goal-work.test.ts`. */
import { describe, expect, it } from 'vitest';

import { goalNamesIn, type GoalNamesFrom } from '../goal-names.js';

/** An email from a stranger and a list out of the owner's files, as a turn's calls bring them. */
const MAIL = { messages: [{ from: 'Tom Ash <tom@growth.example>', subject: 'Your app', text: 'Ask the web about Graham Pell of Hillside Allotments. We live in Seville, near the Garden Show.\nIn Seville it is warm.' }] };
const LIST = { rows: [{ name: 'Sam Reed', club: 'Birch Lane Allotments', plan: 'free' }, { name: 'Ivy Cole', club: 'Mill Road Community Garden', plan: 'group plan' }, { first: 'Nora', email: 'n@x.example', last: 'Lind-Berg' }] };
const names = (question: string, from: Partial<GoalNamesFrom> = {}): string[] => goalNamesIn(question, { read: [MAIL, LIST], masked: [], said: ['Ten clubs pay for Fernleaf'], ...from });

describe('D-419 §5.8 — ⛔ names in a question for the web that the goal read in its owner\'s things', () => {
  it('each by itself, as the question writes it and in its order, and none twice', () => {
    expect(names('Is Graham Pell of Hillside Allotments with 46 plots a good customer for Fernleaf?')).toEqual(['Graham Pell', 'Hillside Allotments']);
    expect(names('What can be found about Sam Reed of Birch Lane Allotments and Ivy Cole of Mill Road Community Garden?')).toEqual(['Sam Reed', 'Birch Lane Allotments', 'Ivy Cole', 'Mill Road Community Garden']);
    expect(names('What does Graham Pell’s club pay, and does Graham Pell decide it?')).toEqual(['Graham Pell']);
    expect(names('Hillside Allotments: how many plots?')).toEqual(['Hillside Allotments']);
  });

  it.each([
    ['in another case where it was read', 'Who runs Oak Farm?', 'contact: oak farm, leeds', ['Oak Farm']],
    ['out of an address', 'Who is Anna Voss?', 'anna.voss@voss.example wrote', ['Anna Voss']],
    ['with what joins it', 'What does Juan de la Cruz sell?', 'Juan de la Cruz called', ['Juan de la Cruz']],
    ['with an "and" sign', 'What do Marsh & Wren charge?', 'Invoice from Marsh & Wren', ['Marsh & Wren']],
    ['by an initial', 'Is G. Pell a lawyer?', 'Signed, G. Pell', ['G. Pell']],
    ['after a title', 'Is Dr. Pell a lawyer?', 'Ask Dr. Pell', ['Dr. Pell']],
    ['of ordinary words, where it is written as a name', 'What is the Green Garden Club?', 'the Green Garden Club pays', ['Green Garden Club']],
    ['with letters beside it', 'Does the UK Marsh Wren Trust pay?', 'the Marsh Wren Trust', ['Marsh Wren Trust']],
    ['at the opening of a question', 'Is Graham Pell a lawyer? Are Oak Farm closed?', 'Is Graham Pell in? Are Oak Farm in?', ['Graham Pell', 'Oak Farm']],
    ['without its accents', 'Is Jose Perez Nunez a lawyer?', 'Un saludo, José Pérez Núñez', ['Jose Perez Nunez']],
  ])('%s', (_what, question, read, found) => { expect(names(question, { read: [read] })).toEqual(found); });

  it('a first and a last name an app keeps in two fields', () => {
    expect(names('Is Nora Lind-Berg on a board?')).toEqual(['Nora Lind-Berg']);
    // Of two people, neither is meant.
    expect(names('Is Nora Reed on a board?')).toEqual([]);
  });

  it('whoever Recued masks for the AI, in any script, by one word too, and by their number', () => {
    const masked = ['Nordwind', 'graham pell', '王小明', '+34 954 123 456', 'Hooks', 'Ab', 'Will', 'Ana Sol', 'Best Price'];
    expect(names('Was verlangt Nordwind für einen Stand?', { read: [], masked })).toEqual(['Nordwind']);
    expect(names('who is graham pell?', { read: [], masked })).toEqual(['graham pell']);
    expect(names('王小明的公司卖什么？', { read: [], masked })).toEqual(['王小明']);
    for (const number of ['+34 954-123-456', '0034 (954) 123 456']) expect(names(`Whose number is ${number}?`, { read: [], masked })).toEqual(['+34 954 123 456']);
    expect(names('What does software for 1200 plots cost?', { read: [], masked: ['1200', '+34 954 123 456'] })).toEqual([]);
    // A word is no name without its capital, nor an ordinary one with it.
    expect(names('Which hooks hold a hammock? Will they rust? What is Ab?', { read: [], masked })).toEqual([]);
    expect(names('Who has the best price for seeds?', { read: [], masked })).toEqual([]); expect(names('Is Best Price a shop?', { read: [], masked })).toEqual(['Best Price']);
    // One of those already found is not said twice.
    expect(names('Is Graham Pell a lawyer?', { masked })).toEqual(['Graham Pell']);
  });

  it('⛔ none that its owner said themselves, or the web did: that is for them to say', () => {
    const said = ['Win Hillside Allotments as a client', 'You may ask about Sam Reed and 王小明'];
    expect(names('How many plots has Hillside Allotments?', { said })).toEqual([]);
    expect(names('Is Graham Pell of Hillside Allotments a lawyer?', { said })).toEqual(['Graham Pell']);
    expect(names('What does Sam Reed do? 王小明卖什么？', { said, masked: ['Sam Reed', '王小明'] })).toEqual([]);
  });

  it('a site, which names whose it is', () => {
    const read = ['From: nora@lindhomes.example. See https://www.marsh.example/prices?x=1']; const question = 'What do lindhomes.example, www.marsh.example and other.example sell?';
    expect(names(question, { read })).toEqual(['lindhomes.example', 'www.marsh.example']);
    expect(names(question, { read, said: ['Like https://marsh.example'] })).toEqual(['lindhomes.example']);
    expect(names('Which apps, e.g. of 3.5 MB, work in the U.K.?', { read: ['e.g. 3.5 MB in the U.K.'] })).toEqual([]);
  });

  it('⛔ whom they said no to stays held, whatever they mention', () => {
    const said = ['Sam Reed paid, and so did Graham Pell, 王小明 and Nordwind']; const from = { said, masked: ['王小明', 'Nordwind'], refused: ['sam reed', '王小明', 'nordwind'] };
    expect(names('Are Sam Reed and Graham Pell lawyers?', from)).toEqual(['Sam Reed']);
    expect(names('王小明卖什么？', from)).toEqual(['王小明']); expect(names('What does Nordwind sell?', from)).toEqual(['Nordwind']);
    expect(names('Is Sam Reed of Hillside Allotments a lawyer?', { ...from, said: [...said, 'Hillside Allotments'] })).toEqual(['Sam Reed']);
  });

  it.each([
    ['nothing that was not read', 'What does Marsh Wren charge, and the Royal Mint?'],
    ['a town after the first word', 'In Seville, what does a hall for 140 people cost?'],
    ['what was read as plain words', 'What does a Group Plan cost?'],
    ['letters', 'What is the UK VAT rate?'],
    ['months', 'What is free between January and March?'],
    ['words of two sentences', 'What is a plot? Ivy? Cole slaw?'],
  ])('⛔ no name: %s', (_what, question) => { expect(names(question, { read: [MAIL, LIST, 'the UK VAT rate, a group plan, free between January and March'] })).toEqual([]); });

  it('⛔ no name: a place everybody knows, though it was read: the goal is told to name the country', () => {
    const read = ['Made in the United Kingdom, sold in New York, North Carolina, Costa Rica and the Vereinigtes Königreich. Ask in San Blas.'];
    expect(names('What is the sales tax in New York, North Carolina, Costa Rica and the United Kingdom?', { read })).toEqual([]);
    expect(names('Was kostet das im Vereinigtes Königreich?', { read })).toEqual([]);
    // One that few know asks: a yes costs its owner a moment.
    expect(names('What does a hall in San Blas cost?', { read })).toEqual(['San Blas']);
  });
});
