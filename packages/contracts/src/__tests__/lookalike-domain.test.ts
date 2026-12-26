/** D-410 ruling 14 (§2) and D-348 §8.5 — a sender's domain that only looks like one the owner knows. 2026-12-25: whom a
 *  sender is compared with is no longer whom the owner already vouches for. */
import { describe, expect, it } from 'vitest';
import { lookalikeDomainOf, type KnownSenderDomain } from '../lookalike-domain.js';

const DAY = 24 * 60 * 60 * 1000;
const JAN = Date.UTC(2026, 0, 5);
/** A domain first written from in `month` of 2026, and here since the same day. */
const known = (domain: string, over: Partial<KnownSenderDomain> = {}): KnownSenderDomain =>
  ({ domain, first_seen: JAN, added_at: JAN, kept: false, ...over });
/** Which of the known names a new sender's domain is taken for. */
const taken = (domain: string, ...names: string[]) => lookalikeDomainOf(domain, names.map((name) => known(name)));

describe('a sender\'s domain that looks like one the owner knows', () => {
  it('reads alike: a digit or a pair of letters that passes for another, a hyphen more', () => {
    for (const [sender, name] of [
      ['paypa1.com', 'paypal.com'], ['g00dwood.com', 'goodwood.com'], ['acrne.com', 'acme.com'], ['vvillow.com', 'willow.com'],
      ['c1ub.com', 'club.com'], ['shop-example.com', 'shopexample.com'], ['pa-y-pal.com', 'paypal.com'], ['1bm.com', 'ibm.com'],
    ]) expect({ sender, taken: taken(sender!, name!) }).toEqual({ sender, taken: name });
  });

  it('is one change away: a letter other, left out, doubled, or two swapped', () => {
    for (const sender of ['tilla.com', 'tila.com', 'tiilia.com', 'tiila.com', 'tilias.com']) {
      expect({ sender, taken: taken(sender, 'tilia.com') }).toEqual({ sender, taken: 'tilia.com' });
    }
    // Swapped letters that do not read alike.
    expect(taken('hrabor.com', 'harbor.com')).toBe('harbor.com');
    // Two changes only in a long name, where two still leave it the one people read.
    expect(taken('harborcofeecopany.com', 'harborcoffeecompany.com')).toBe('harborcoffeecompany.com');
    expect(taken('harbur-cafe.com', 'harborcafe.com')).toBeUndefined();
  });

  it('has the same name under another ending', () => {
    for (const sender of ['acme.net', 'acme.co', 'acme.co.uk', 'acme.com.br', 'mail.acme.net']) {
      expect({ sender, taken: taken(sender, 'acme.com') }).toEqual({ sender, taken: 'acme.com' });
    }
    // Another ending with a changed letter is two differences, and most often another company.
    expect(taken('acne.net', 'acme.com')).toBeUndefined();
  });

  it('is not judged on a short name, where neighbours are other companies', () => {
    expect(taken('ab.io', 'ac.io')).toBeUndefined();
    expect(taken('sap.com', 'sas.com')).toBeUndefined();
    expect(taken('ibm.net', 'ibm.com')).toBeUndefined();
    // Two letters are not, even where they read the same.
    expect(taken('lo.com', 'io.com')).toBeUndefined();
    // Four letters are enough.
    expect(taken('acne.com', 'acme.com')).toBe('acme.com');
  });

  it('⛔ is never the same site: another address, another host of it, or its own country form', () => {
    expect(taken('paypal.com', 'paypal.com')).toBeUndefined();
    expect(taken('mail.paypal.com', 'paypal.com')).toBeUndefined();
    expect(taken('paypal.com', 'mail.paypal.com')).toBeUndefined();
    expect(taken('billing.acme.co.uk', 'acme.co.uk')).toBeUndefined();
    // `co.uk` is no site of its own: two companies under it share nothing.
    expect(taken('harbor.co.uk', 'tilia.co.uk')).toBeUndefined();
  });

  it('is not a mailbox at a public provider, whose many endings imitate nobody', () => {
    for (const [sender, name] of [['yahoo.fr', 'yahoo.com'], ['yandex.kz', 'yandex.ru'], ['outlook.de', 'outlook.com'], ['ymail.com', 'gmail.com'],
      ['gmail.com', 'gmal.com']]) {
      expect({ sender, taken: taken(sender!, name!) }).toEqual({ sender, taken: undefined });
    }
    // A provider's name under an ending it has none of is an imitation, and so is a changed one.
    expect(taken('gmail.co', 'gmail.com')).toBe('gmail.com');
    expect(taken('gmai1.com', 'gmail.com')).toBe('gmail.com');
  });

  it('is not seen in a word added, or in a known name set before another site (said in the spec)', () => {
    expect(taken('paypal-help.com', 'paypal.com')).toBeUndefined();
    expect(taken('paypal.com.example.net', 'paypal.com')).toBeUndefined();
  });

  it('takes a domain as it is written: letters of any case, a closing dot; and nothing that is no domain', () => {
    expect(taken('PayPa1.COM.', 'PAYPAL.com')).toBe('PAYPAL.com');
    for (const not of ['', 'localhost', '.com', 'a..com']) expect({ not, taken: taken(not, 'paypal.com') }).toEqual({ not, taken: undefined });
    expect(lookalikeDomainOf('paypa1.com', [known('localhost'), known('')])).toBeUndefined();
  });
});

describe('⛔ whom a sender is compared with: a domain on file is not one the owner knows', () => {
  it('a stranger whose first email made them a contact is still compared, on that email and on each one after', () => {
    // As the contacts read when the case is judged: the sender's own domain is already there, by their own email.
    const paypal = known('paypal.com');
    const own = known('paypa1.com', { first_seen: JAN + 90 * DAY, added_at: JAN + 90 * DAY });
    expect(lookalikeDomainOf('paypa1.com', [paypal, own])).toBe('paypal.com');
    expect(lookalikeDomainOf('paypa1.com', [own, paypal])).toBe('paypal.com');
  });

  it('casts no doubt on the one they copy, whatever date their emails carry', () => {
    const paypal = known('paypal.com');
    for (const first_seen of [JAN + 90 * DAY, JAN - 4000 * DAY]) {
      const copy = known('paypa1.com', { first_seen, added_at: JAN + 90 * DAY });
      expect(lookalikeDomainOf('paypal.com', [paypal, copy])).toBeUndefined();
      expect(lookalikeDomainOf('paypa1.com', [paypal, copy])).toBe('paypal.com');
    }
  });

  it('of two that came in one import, in any order, the older by its emails is the known one', () => {
    for (const minutes of [-90, 90]) {
      const paypal = known('paypal.com', { first_seen: JAN - 900 * DAY });
      const copy = known('paypa1.com', { first_seen: JAN - 3 * DAY, added_at: JAN + minutes * 60_000 });
      expect(lookalikeDomainOf('paypa1.com', [copy, paypal])).toBe('paypal.com');
      expect(lookalikeDomainOf('paypal.com', [copy, paypal])).toBeUndefined();
    }
  });

  it('two on one email say nothing about each other: whoever writes chooses whom to copy in', () => {
    const at = { first_seen: JAN + 90 * DAY, added_at: JAN + 90 * DAY };
    expect(lookalikeDomainOf('paypa1.com', [known('paypal.com', at), known('paypa1.com', at)])).toBeUndefined();
  });

  it('a sender whose site the owner keeps someone at is past the question, by any of its hosts', () => {
    const later = { first_seen: JAN + 90 * DAY, added_at: JAN + 90 * DAY };
    expect(lookalikeDomainOf('acme.net', [known('acme.com'), known('acme.net', { ...later, kept: true })])).toBeUndefined();
    expect(lookalikeDomainOf('acme.net', [known('acme.com'), known('acme.net', later), known('eu.acme.net', { ...later, kept: true })]))
      .toBeUndefined();
    // Keeping someone at the known one says nothing for the copy.
    expect(lookalikeDomainOf('acme.net', [known('acme.com', { kept: true }), known('acme.net', later)])).toBe('acme.com');
  });

  it('one the owner keeps someone at is compared though it came later, and is named first', () => {
    const later = { first_seen: JAN + 90 * DAY, added_at: JAN + 90 * DAY };
    expect(lookalikeDomainOf('tilla.com', [known('tilla.com'), known('tilia.com', { ...later, kept: true })])).toBe('tilia.com');
    expect(lookalikeDomainOf('tilla.com', [known('tila.com'), known('tilia.com', { ...later, kept: true })])).toBe('tilia.com');
    // Else the oldest.
    expect(lookalikeDomainOf('tilla.com', [known('tilia.com', { first_seen: JAN + DAY }), known('tila.com')])).toBe('tila.com');
  });
});
