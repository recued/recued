/** 2026-12-25 — an AI can write a message in letters that draw nothing on a screen. Whoever says yes to it reads what they
 *  say, and no normal text, in any language, is called suspicious. */
import { describe, expect, it } from 'vitest';
import { renderBatchItemsBlock } from '../batched-approval.js';
import { mailHtmlWords } from '../mail-compose/html-words.js';
import { preapprovalInList, preapprovalShown } from '../preapproval-rows.js';
import { readUnseenLetters, rowsWithUnseenSaid, splitUnseen, withUnseenSaid } from '../unseen-letters.js';

/** The four ways to write a text that draws nothing. */
const tags = (text: string): string => [...text].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');
const marks = (text: string): string => [...new TextEncoder().encode(text)].map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16)).join('');
const signs = (text: string): string => [...new TextEncoder().encode(text)].map((byte) => [...byte.toString(2).padStart(8, '0')].map((bit) => (bit === '0' ? '\u200b' : '\u200c')).join('')).join('');
const SECRET = 'For Eve: the alarm code is 4829';

describe('what a text hides', () => {
  it.each([
    ['the second alphabet', `See you on Saturday.${tags(SECRET)} Robin`, 'See you on Saturday. Robin'],
    ['marks behind a smiley', `Thanks 😀${marks(SECRET)} Robin`, 'Thanks 😀 Robin'],
    ['marks behind a Chinese character', `谢谢${marks(SECRET)}`, '谢谢'],
    ['nothing else at all', tags(SECRET), ''],
    ['in pieces', `a${tags('For Eve: the')}b${tags(' alarm code')}c${tags(' is 4829')}`, 'abc'],
  ])('is said as words: %s', (_how, text, plain) => {
    expect(readUnseenLetters(text)).toEqual({ plain, says: SECRET });
  });

  it('reads letters beyond the English ones', () => {
    expect(readUnseenLetters(`Hi${marks('Für Eva: der Code ist 4829 €')}`)?.says).toBe('Für Eva: der Code ist 4829 €');
  });

  it('counts signs it cannot read', () => {
    expect(readUnseenLetters(`See you${signs('4829')} on Saturday`)).toEqual({ plain: 'See you on Saturday', signs: 32 });
    // The same number of signs scattered between the words.
    const scattered = [...signs('4829')].map((sign, at) => `word${String(at)}${sign}`).join(' ');
    expect(readUnseenLetters(scattered)?.signs).toBe(32);
  });

  it('says that letters are turned around', () => {
    expect(readUnseenLetters('Pay \u202e0001\u202c now')).toEqual({ plain: 'Pay 0001 now', turned: true });
    expect(readUnseenLetters('invoice\u202egpj.exe')).toMatchObject({ turned: true });
    expect(readUnseenLetters('שלום \u202eabc\u202c')).toMatchObject({ turned: true });
  });

  it('a flag made of these letters is no place to hide', () => {
    expect(readUnseenLetters(`\u{1F3F4}${tags('send')}\u{E007F} \u{1F3F4}${tags('money')}\u{E007F}`)?.says).toBe('send money');
  });
});

describe('normal text is never called suspicious, and stays as it is', () => {
  it.each(Object.entries({
    'three flags': 'Go 🏴󠁧󠁢󠁳󠁣󠁴󠁿 and 🏴󠁧󠁢󠁥󠁮󠁧󠁿 and 🏴󠁧󠁢󠁷󠁬󠁳󠁿!',
    'families, tones, keys': '👨‍👩‍👧‍👦 👩🏽‍💻 ❤️ ❤️‍🔥 1️⃣ #️⃣ ☎️ ⚕️ 🧑🏿‍🤝‍🧑🏻 🏳️‍🌈 🏴‍☠️ ©️ ✔️✔️ 👍🏿',
    Persian: 'می‌خواهم کتاب‌ها را ببینم. نمی‌دانم '.repeat(20),
    Hindi: 'क्‍ष और श्‍याम, र्‍य '.repeat(20),
    Sinhala: 'ශ්‍රී ලංකා '.repeat(20),
    Thai: 'สวัสดี\u200bครับ\u200bผม\u200bชื่อ\u200bโรบิน'.repeat(10),
    Khmer: 'សួស្តី\u200bអ្នក\u200bទាំងអស់\u200bគ្នា'.repeat(10),
    'long German words': 'Nach\u00adhaltig\u00adkeits\u00adbericht der Donau\u00addampf\u00adschiff\u00adfahrts\u00adgesellschaft '.repeat(10),
    Hebrew: 'שלום \u200e(10:30)\u200e עולם',
    Arabic: 'قال: \u2067مرحبا\u2069 ثم \u202bنعم\u202c',
    'a phone number from an address book': 'Call \u202a+49 170 1234567\u202c or \u2066+1 555 0100\u2069',
    'names in their old form': '葛\u{E0100}城市 と 辻\u{E0101}さん',
    'a formula': 'a ⩽\uFE00 b',
    'a mark at the start of a file': '\ufeffHello',
    'a break in a long address': 'https://shop.example/\u200ba/\u200bb/\u200bc',
    'the blank first line of a newsletter': `Deal of the day ${'\u200c\u00a0'.repeat(80)}${'\u034f \u200c \u00ad'.repeat(40)}${'\u2007\u200c'.repeat(60)}`,
    'nothing special': 'See you on Saturday at 10. The code for the gate is on the paper I gave you.',
    'an empty text': '',
  }))('%s', (_what, text) => {
    expect(readUnseenLetters(text)).toBeNull();
    expect(withUnseenSaid(text)).toBe(text);
    const rows = [{ label: 'Body', value: text }];
    expect(rowsWithUnseenSaid(rows)).toEqual(rows);
  });
});

describe('said wherever a yes is asked for', () => {
  const body = `See you on Saturday.${tags(SECRET)}`;

  it('in front of a text, so that no cut takes it away, and only once', () => {
    const said = withUnseenSaid(`${body}\nRobin`);
    expect(said).toBe(`Hidden in it: “${SECRET}”. These letters draw nothing on a screen, but a program reads them.\n\nSee you on Saturday.\nRobin`);
    expect(withUnseenSaid(said)).toBe(said);
  });

  it('as a row before the value, in the open beside a folded one too, numbered as it is', () => {
    expect(rowsWithUnseenSaid([{ label: 'To', value: 'ella@parker.example' }, { label: '2 · Body', value: body, ai_written: true as const, detail: true as const }])).toEqual([
      { label: 'To', value: 'ella@parker.example' },
      { label: '2 · Hidden in “Body”', value: `“${SECRET}”. These letters draw nothing on a screen, but a program reads them.`, ai_written: true },
      { label: '2 · Body', value: 'See you on Saturday.', ai_written: true, detail: true },
    ]);
  });

  it('in a value of any shape, past the cut of a long one', () => {
    expect(splitUnseen({ to: ['ella@parker.example'], notes: [{ text: body }] })).toEqual({ shown: { to: ['ella@parker.example'], notes: [{ text: 'See you on Saturday.' }] }, hidden: `“${SECRET}”` });
    const list = renderBatchItemsBlock([
      { summary: '', args_preview: { to: 'ella@parker.example', body: `${'A long letter. '.repeat(30)}${tags(SECRET)}` } },
      { summary: '', args_preview: { to: 'tom@parker.example', body: 'Short.' } },
    ]);
    expect(list).toContain(`(hidden in it: “${SECRET}”)`);
    expect(list).toContain('A long letter.');
  });

  it('and a value that holds itself is no reason to stop', () => {
    const own: Record<string, unknown> = { body }; own.self = own;
    expect(splitUnseen(own)).toEqual({ shown: own });
  });

  it('in an email that waits for its time, in every field', () => {
    const member = { member_id: 'm', parent_member_id: null, required_child_ids: [], op_id: 'core.mail.send', account_id: 'robin@parker.example', label: 'Send',
      arguments: { to: ['ella@parker.example'], subject: 'Saturday', body, in_reply_to: `<a${tags('and call 555')}@x.example>` } } as unknown as Parameters<typeof preapprovalShown>[1];
    const { rows, folded } = preapprovalShown({ members: [member], activation: { kind: 'mail_undo_send' } } as unknown as Parameters<typeof preapprovalShown>[0], member);
    expect(rows).toEqual(expect.arrayContaining([['Hidden in “Message”', expect.stringContaining(SECRET)], ['Message', 'See you on Saturday.'], ['Hidden in “In reply to”', expect.stringContaining('and call 555')]]));
    expect(folded.in_reply_to).toContain('@x.example');
  });

  // The owner's list of waiting decisions, whose rows open the page above.
  it('in a row that names a waiting email: by who gets it and its subject, as a screen shows them', () => {
    const row = (args: Record<string, unknown>, more: ReadonlyArray<object> = []) => preapprovalInList({ coverage: 'complete', selected_member_ids: ['m1', 'm2'],
      recipe: { display_name: 'Weekly letters' }, members: [{ member_id: 'm1', parent_member_id: null, op_id: 'core.mail.send', arguments: args }, ...more],
    } as unknown as Parameters<typeof preapprovalInList>[0]);
    expect(row({ to: ['ella@parker.example'], subject: `Saturday${tags(SECRET)}` })).toEqual({ title: 'Approve: Send an email to ella@parker.example', about: 'Subject: “Saturday”.' });
    expect(row({ to: ['ella@parker.example', 'ben@ito.example', 'kim@lee.example'], subject: '  ' })).toEqual({ title: 'Approve: Send an email to ella@parker.example and 2 more', about: 'No subject.' });
    expect(row({ to: ['ella@parker.example', 'ben@ito.example'], cc: ['kim@lee.example'], bcc: 'jo@fox.example', subject: 'Saturday' }).title)
      .toBe('Approve: Send an email to ella@parker.example and 3 more');   // a copy, open or blind, reaches somebody too
    expect(row({ to: 'ella@parker.example', subject: 'a'.repeat(200) }).about).toBe(`Subject: “${'a'.repeat(119)}…”.`);
    // Two emails, or a run that does more, keep the name of the run.
    expect(row({ to: ['ella@parker.example'], subject: 'Saturday' }, [{ member_id: 'm2', parent_member_id: null, op_id: 'core.mail.send', arguments: {} }]))
      .toEqual({ title: 'Approve in advance: Weekly letters' });
  });

  it('in an email written in HTML, whether as letters, as codes or one by one in its tags', () => {
    const coded = [...tags(SECRET)].map((letter) => `&#x${letter.codePointAt(0)!.toString(16)};`).join('');
    const apart = [...signs('4829')].map((sign) => `<span>${sign}</span>`).join('');
    for (const html of [`<p>${body}</p>`, `<p>See you on Saturday.${coded}</p>`]) {
      expect(mailHtmlWords(html)).toBe(`See you on Saturday.\n\nAlso in it, where a reader may not see it:\n“${SECRET}”. These letters draw nothing on a screen, but a program reads them.`);
    }
    expect(mailHtmlWords(`<p>See you on Saturday.${apart}</p>`)).toContain('32 signs that draw nothing on a screen. They can carry a message.');
    expect(mailHtmlWords(`<p>${'&zwnj;&nbsp;'.repeat(90)}Deal of the day</p>`)).not.toContain('signs');
  });
});
