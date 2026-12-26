import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { languageOf, mailLanguages } from '../mail-languages.js';

/** 1,196 short made-up emails in 36 languages, written by other models for the sign-in line. */
const EMAILS = JSON.parse(readFileSync(new URL('./fixtures/mail-sign-in.json', import.meta.url), 'utf8')) as Array<[lang: string, kind: string, subject: string, body: string]>;
const NAME = new Intl.DisplayNames(['en'], { type: 'language' });
/** Malay reads as Indonesian and is found by its words; the fixture's Norwegian is Bokmål. */
const EXPECTED: Readonly<Record<string, string>> = { ms: 'Indonesian', nb: 'Norwegian', 'zh-TW': 'Chinese' };

it('names no wrong language, and leaves an email of a few words unnamed', () => {
  const said = EMAILS.map(([lang, , subject, body]) => ({ lang, right: EXPECTED[lang] ?? NAME.of(lang), named: languageOf(`${subject}\n${body}`) }));
  const wrong = said.filter((one) => one.named !== undefined && one.named !== one.right);
  expect(wrong.length).toBeLessThanOrEqual(3);   // measured: a Serbian email read as Russian, a Catalan one as Spanish
  expect(said.filter((one) => one.named === one.right).length / said.length).toBeGreaterThan(0.8);
  // Every language is named at least once, so a mailbox that holds some of them says so.
  expect([...new Set(said.map((one) => one.lang))].filter((lang) => !said.some((one) => one.lang === lang && one.named === one.right))).toEqual([]);
});

// Read as German, Spanish and Finnish until "am" was English too and "tu es" French; one kana among four characters as Chinese.
it('names no wrong language for a line people write to each other either', () => {
  for (const [text, language] of [['Hi Sam, I am available at 10 am.', 'English'], ['I am in the office at 9 am, am I early?', 'English'], ['Merci ! Tu es libre demain ?', 'French'],
    ['Tu es où ?', 'French'], ['On se voit ce soir ?', undefined], ['Te llamo luego', undefined], ['Afspraak tandarts morgen 10:00', undefined],
    ['ご予約確認', 'Japanese'], ['会議の件', 'Japanese'], ['预约确认', 'Chinese']] as const) expect([text, languageOf(text)]).toEqual([text, language]);
});

it('counts emails, the most frequent language first, at most five, and says nothing it cannot tell', () => {
  const text = { English: 'Hello, will you be at home on Friday? I have the keys for you.', German: 'Guten Tag, wir buchen den Betrag von Ihrem Konto ab.',
    French: 'Bonjour, votre réservation est confirmée pour vous.', Spanish: 'Buenos días, le envío la factura por la reparación.',
    Dutch: 'Beste Robin, uw afspraak is op dinsdag, bel ons voor een dag van tevoren.', Italian: 'Buongiorno, la fattura è per il mese di gennaio, grazie.' };
  const box = (bodies: readonly (string | null)[]) => ({ platform: 'mail', slug: 'inbox',
    list: ({ limit }: { limit?: number }) => { expect(limit).toBeGreaterThan(0); return bodies.map((body_inline) => ({ hot_fields: {}, body_inline })); } }) as never;
  expect(mailLanguages([box([text.German, text.English, text.German]), box([text.German, 'Keys', null])])).toEqual(['German', 'English']);
  expect(mailLanguages([box([...Object.values(text), text.English])])).toHaveLength(5);
  expect(mailLanguages([box([...Object.values(text), text.English])])[0]).toBe('English');
  expect(mailLanguages([box(['Keys', null])])).toEqual([]);
});
