/** D-410 ruling 14 (§2) and D-348 §8.5 — a sender's domain that only looks like one the owner knows (`paypa1.com` beside
 *  `paypal.com`): one rule for an AI automation's floor and for what stops an arrival's offer.
 *
 *  2026-12-25 — ⛔ A DOMAIN IN THE CONTACTS IS NOT A DOMAIN THE OWNER KNOWS. The rule ended at a sender whose own domain
 *  was on the list, and a sender's first email makes them a contact before anything judges it: it never fired. Whom a
 *  sender is compared with, and who is past the question, are two facts now ({@link KnownSenderDomain}).
 *
 *  What is compared is the site's name as a reader takes it in, never the whole domain, whose length says nothing.
 *  Measured over 1,000,000 real domains: it stops 0.03%, 0.14% and 0.31% of honest new senders beside 300, 1,000 and
 *  3,000 known domains (the edit distance of whole domains before it: 0.2%, 1% and 2.6%), three in four of them the same
 *  name under another ending, and it sees 89 to 100% of each kind of copy.
 *
 *  Not seen: letters of another alphabet (`xn--…`), a word added (`paypal-help.com`), a name set in front of another site
 *  (`paypal.com.example.net`), and someone else's address at the same public provider. */

import { FREE_MAIL_DOMAINS } from './free-mail-domains.js';

/** A domain some address in the owner's contacts has, and what tells an imitation from the one it imitates. */
export interface KnownSenderDomain {
  readonly domain: string;
  /** The earliest date on an email or an event of one of its addresses, ms. ⚠ The email's own word: a sender may date
   *  theirs back. */
  readonly first_seen: number;
  /** When Recued first had one of its addresses, by this server's own clock, ms. */
  readonly added_at: number;
  /** The owner keeps someone there: they saved or imported the contact themself. No email, form, recipe or AI can say
   *  so. */
  readonly kept: boolean;
}

interface Site {
  readonly domain: string;
  /** The label people read: `acme` in `mail.acme.co.uk`. */
  readonly name: string;
  readonly ending: string;
  /** The name with the signs that pass for one another made one. */
  readonly read: string;
}

/** What stands before a country's two letters as part of the ending: `acme.co.uk`, `acme.com.br`. */
const SECOND_LEVELS: ReadonlySet<string> = new Set([
  'ac', 'co', 'com', 'edu', 'go', 'gob', 'gov', 'gouv', 'gv', 'ltd', 'me', 'mil', 'ne', 'net', 'nom', 'or', 'org', 'plc', 'sch', 'web',
]);

/** Public mailbox providers that give addresses under many endings (`yahoo.fr`, `outlook.de`, `yandex.kz`): one there says
 *  who hosts a mailbox, and imitates nobody. */
const MANY_ENDINGS: ReadonlySet<string> = new Set([
  'email', 'free', 'hotmail', 'inbox', 'interia', 'libero', 'live', 'mail', 'onet', 'orange', 'outlook', 'proton', 'terra', 'tiscali',
  'tuta', 'tutanota', 'wanadoo', 'yahoo', 'yandex', 'zoho',
]);

const SIGNS: Readonly<Record<string, string>> = { '0': 'o', '1': 'l', i: 'l', '3': 'e', '5': 's', '-': '' };
const PAIRS: Readonly<Record<string, string>> = { rn: 'm', vv: 'w', cl: 'd' };
/** Single signs first: `c1` reads `cl`, and `cl` reads `d`. */
const readAs = (name: string): string =>
  name.replace(/[0135i-]/gu, (sign) => SIGNS[sign]!).replace(/rn|vv|cl/gu, (pair) => PAIRS[pair]!);

const siteOf = (domain: string): Site | undefined => {
  const labels = domain.trim().toLowerCase().replace(/\.$/u, '').split('.');
  const last = labels.length - 1;
  if (last < 1 || labels.includes('')) return undefined;
  const at = last - (last >= 2 && labels[last]!.length === 2 && SECOND_LEVELS.has(labels[last - 1]!) ? 2 : 1);
  const name = labels[at]!;
  return { domain: labels.slice(at).join('.'), name, ending: labels.slice(at + 1).join('.'), read: readAs(name) };
};

/** Whether one change makes a name the other: a letter other, more or fewer, or two neighbours swapped. */
const oneChange = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const left = a.slice(start, endA);
  const right = b.slice(start, endB);
  return left.length + right.length <= 1 || (left.length === 1 && right.length === 1)
    || (left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0]);
};

/** Whether two changes do, by the plain edit distance. */
const twoChanges = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 2) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...current) > 2) return false;
    previous = current;
  }
  return previous[b.length]! <= 2;
};

/** Whether a reader could take one site for another, which it is not. A short name leaves less to compare, and short names
 *  stand close together: three letters only when they read the same, four for one change or for another ending, twelve
 *  for two changes. */
const looksLike = (a: Site, b: Site): boolean => {
  const least = Math.min(a.name.length, b.name.length);
  const same = a.read === b.read;
  if (a.ending !== b.ending) return same && least >= 4 && !(a.name === b.name && MANY_ENDINGS.has(a.name));
  return (same && least >= 3) || (least >= 4 && oneChange(a.name, b.name)) || (least >= 12 && twoChanges(a.name, b.name));
};

type Since = Pick<KnownSenderDomain, 'first_seen' | 'added_at'>;

/** A mailbox's first import brings years of mail within hours, in any order. */
const ONE_IMPORT_MS = 24 * 60 * 60 * 1000;

/** Which of two was here first: by this server's own clock, which no sender can set back, and by the dates on their
 *  emails when both came within one import. */
const isOlder = (one: Since, other: Since): boolean =>
  Math.abs(other.added_at - one.added_at) > ONE_IMPORT_MS ? one.added_at < other.added_at : one.first_seen < other.first_seen;

/** The domain a sender's looks like and is not, among those the owner knows; none for a sender whose site the owner keeps
 *  someone at, or one at a public mailbox provider.
 *
 *  ⛔ Compared only with a domain that was here before the sender's own, or one the owner keeps someone at: a stranger who
 *  copies a customer's domain casts doubt on themself, never on the customer. */
export const lookalikeDomainOf = (domain: string, known: Iterable<KnownSenderDomain>): string | undefined => {
  const sender = siteOf(domain);
  if (sender === undefined || FREE_MAIL_DOMAINS.has(sender.domain)) return undefined;
  let own: Since = { first_seen: Number.POSITIVE_INFINITY, added_at: Number.POSITIVE_INFINITY };
  const alike: KnownSenderDomain[] = [];
  for (const one of known) {
    const site = siteOf(one.domain);
    if (site === undefined) continue;
    if (site.domain !== sender.domain) {
      if (looksLike(sender, site)) alike.push(one);
    } else if (one.kept) {
      return undefined;
    } else {
      own = { first_seen: Math.min(own.first_seen, one.first_seen), added_at: Math.min(own.added_at, one.added_at) };
    }
  }
  const there = alike.filter((one) => one.kept || isOlder(one, own))
    .sort((a, b) => Number(b.kept) - Number(a.kept) || a.first_seen - b.first_seen || (a.domain < b.domain ? -1 : 1));
  return there[0]?.domain;
};
