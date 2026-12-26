/** D-423 P3 — which emails bring a sign-in code or a password link (`mail-sign-in.ts`), over 1,196 emails other models made up
 *  in 36 languages: codes, links, and ordinary emails full of numbers (discounts, parcels, bookings, front doors, invoices).
 *
 *  ⚠ The rule was tuned on these, so a perfect score here is no promise about the next email. On emails it had never seen it
 *  marked 70 of 72 codes, 28 of 28 links and 6 of 100 ordinary ones (D-423, "Built"). What this file holds is that
 *  a word added for one language costs no other. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { mailSignIn, standsAsSignInCode, theSignInCode } from '../mail-sign-in.js';
import { asTyped, sameCode } from '../typed-text.js';

type Email = readonly [language: string, kind: 'code' | 'link' | 'ordinary', subject: string, opening: string];
const EMAILS = JSON.parse(readFileSync(new URL('./fixtures/mail-sign-in.json', import.meta.url), 'utf8')) as Email[];

describe('D-423 — an email that brings a sign-in code or a password link', () => {
  it('is told from an ordinary one in 36 languages', () => {
    const wrong = EMAILS.filter(([, kind, subject, opening]) => (mailSignIn(subject, opening) === null) !== (kind === 'ordinary'));
    // Both name no code: "2041 is what you need", "authorise the payment with code 540 862" beside a ticket shop.
    expect(wrong.map(([language, kind, subject]) => `${language} ${kind}: ${subject}`)).toEqual([
      'en code: Your Parcelly account: 2041', 'en code: Payment authorisation required',
    ]);
    expect([EMAILS.length, new Set(EMAILS.map(([language]) => language)).size]).toEqual([1196, 36]);
  });

  it('says which of the two it is, so the line names the right thing', () => {
    const mixed = EMAILS.filter(([, kind, subject, opening]) => {
      const found = mailSignIn(subject, opening);
      return kind !== 'ordinary' && found !== null && found.kind !== kind;
    });
    // The Hindi one says "password" and never "code".
    expect(mixed.map(([language]) => language)).toEqual(['hi']);
  });

  it.each([
    ['482 915', 'Your code', 'Your sign-in code is 482 915. It expires in 10 minutes.'],
    ['K7M-2P9', 'Sign in to Fable', 'Enter K7M-2P9 to sign in.'],
    ['771402', 'Hi', 'Use 771402 to log in. Your order 58213 ships tomorrow.'],
    ['٤٨٢٩١٥', 'رمز التحقق', 'رمز التحقق الخاص بك هو ٤٨٢٩١٥'],
    ['482915', 'Code from your meeting app', 'Your verification code for the meeting app is 482915. Meeting ID and passcode follow by email.'],
  ])('keeps the code as the email writes it (%s)', (code, subject, text) => {
    expect(mailSignIn(subject, text)).toEqual({ kind: 'code', code });
  });

  it.each([
    ['a changed password', 'Your password was changed', 'Your password was changed on 12 December. If this was you, there is nothing to do.'],
    ['a year', 'Your 2027 plan', 'Sign in to see your plan for 2027.'],
    ['a price', 'Your payment', 'We received your payment of £4,820.00. Sign in to see it.'],
    ['a flat’s key box', 'Your stay', 'The code for the key box is 4821. Enter it to get in.'],
    ['a car park', 'Lunch', 'Friday at 12:30? The code for the car park is 4821.'],
    ['a video call', 'Budget meeting', 'Join Zoom Meeting https://zoom.example/j/84512345678 Meeting ID: 845 1234 5678 Passcode: 482915'],
    ['a video call in German', 'Budgetbesprechung', 'Einladung zu einer Besprechung. Besprechungs-ID: 845 1234 5678 Kenncode: 482915'],
    ['nothing at all', '', ''],
  ])('leaves %s alone', (_what, subject, text) => { expect(mailSignIn(subject, text)).toBeNull(); });

  it('reads the one code to type from 424 of the 427 that bring one, never another number, and none from the rest', () => {
    // What another model read as the code in each, in the emails' order.
    const codes = JSON.parse(readFileSync(new URL('./fixtures/mail-sign-in-codes.json', import.meta.url), 'utf8')) as string[];
    const missed: string[] = [], wrong: string[] = [];
    for (const [i, [language, , subject, opening]] of EMAILS.filter(([, kind]) => kind === 'code').entries()) {
      const code = theSignInCode(subject, opening);
      if (code === undefined) missed.push(`${language}: ${subject}`);
      else if (asTyped(code) !== codes[i]) wrong.push(`${language}: ${subject}: ${code}, not ${String(codes[i])}`);
    }
    expect(wrong).toEqual([]);
    // Then the owner types it by hand, as before.
    expect([codes.length, missed.length]).toEqual([427, 3]);
    expect(EMAILS.filter(([, kind, subject, opening]) => kind !== 'code' && theSignInCode(subject, opening) !== undefined)).toEqual([]);
  });

  it.each([
    ['two codes, either of which could be meant', 'Your code', 'Your code is 482915. For the app, your code is 771402.', undefined],
    ['the same code twice', '482915 is your code', 'Your sign-in code is 482 915.', '482915'],
    ['a reference beside it', 'Confirm your payment', 'Your security code is 482915. Reference 77120345.', '482915'],
    ['no code', 'Lunch', 'Friday at 12:30?', undefined],
  ])('with %s: %s', (_what, subject, text, code) => {
    const found = theSignInCode(subject, text);
    expect(found === undefined ? undefined : asTyped(found)).toBe(code);
  });

  it('answers for one number: the code of an email, and not its order number', () => {
    const text = 'Thanks for your order 58213. We send the three lamps on Friday, and the shade for the big one follows a week later from our '
      + 'workshop in Leeds, as you agreed with Anna on the phone. Your sign-in code is 771 402. It expires in 10 minutes.';
    const stands = (code: string): boolean => standsAsSignInCode('Hello', text, (written) => sameCode(code, written));
    expect([stands('771402'), stands('58213'), stands('99999')]).toEqual([true, false, false]);
  });

  it('knows the code from the payment it is for, so typing the invoice number asks nothing', () => {
    const bank = 'Hello Robin,\n\nyour security code is 482915. It confirms this payment:\n\n£1,940.00 to Larch & Sons Timber, 60-12-09 20993417, reference 5520\n\nThis code is only for you.\n\nBusiness Bank';
    const taken = (subject: string, text: string, ...numbers: string[]): string[] =>
      numbers.filter((number) => standsAsSignInCode(subject, text, (written) => sameCode(number, written)));
    expect(taken('Your security code', bank, '482915', '5520', '20993417', '1940')).toEqual(['482915']);
    // Words that could belong to either number count for both: a question too many, never a code that goes without one.
    expect(taken('Your code', '482915 is your code to approve payment 5520 to Larch.', '482915', '5520')).toEqual(['482915', '5520']);
    // On a line of its own below its name.
    expect(taken('Approve your payment', 'Reference 5520.\n\nYour code:\n\n482 915\n\nEnter it to approve the payment.', '482915', '5520')).toEqual(['482915']);
    expect(taken('Zahlung freigeben', 'Rechnungsreferenz 5520. Ihre TAN lautet 482915. Geben Sie sie ein, um die Zahlung freizugeben.', '482915', '5520')).toEqual(['482915']);
    // Nothing in it is called the code there: any that stands where one would may be it.
    expect(taken('Your sign-in code', 'Enter this to sign in to Ledger. It works for ten minutes, and only on the device that asked for it.\n\n482915', '482915')).toEqual(['482915']);
  });

  it('is quick on a text made to slow it down', () => {
    const texts = ['1'.repeat(9_000), 'a@'.repeat(4_500), '<'.repeat(9_000), 'sign in '.repeat(1_200), '12 '.repeat(3_000), 'A1-'.repeat(3_000), 'link '.repeat(1_800)];
    mailSignIn('', ''); // the first one builds the rules
    const started = performance.now();
    for (const text of texts) mailSignIn(text.slice(0, 400), text);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
