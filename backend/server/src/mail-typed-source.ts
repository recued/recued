/**
 * D-423 P3b — where a number came from that is typed into a page.
 *
 * *"This number came by email at 10:42: “Your security code”, from
 * no-reply@bank.example."* The question a held browser write asks says so when
 * what it types stands in an email that has just come, or on a page the same
 * reader has read. And a sign-in code that has just come asks where the owner
 * lets these writes run without asking: a pass for a site was never given for it.
 *
 * It compares and does not guess (`typed-text.ts`), so it knows a number again in
 * any language and any digits. By its words it reads one thing: whether the number
 * stands there as a sign-in code (`mail-sign-in.ts`). An order number or a booking
 * code is named in the question, and never asks where a pass stands.
 *
 * ⛔ The number is never in these words. An ask is read in Telegram, Slack and
 * email too, and what goes into a protected field is shown nowhere: a code in an
 * email's subject is covered.
 */

import {
  aiAutomationAddressOf, browserPassSiteOf, parseBridgeKey, parseBrowserActSteps, stripCorePrefix, TYPED_FROM_MAX,
  type CollectionRecord, type HeldBrowserTarget, type TypedFrom, type TypedFromSource,
} from '@recued/contracts';
import { extractAskId } from '@recued/notification';
import type { PageRead } from './bridges/pages-read.js';
import { MAIL_CHAT_CONVERSATION_FIELD, MAIL_SENDER_CHECK_FIELD, storedSenderCheck } from './collections/mail/mail-collection.js';
import type { Collection } from './collections/types.js';
import { standsAsSignInCode, theSignInCode, withoutAddresses } from './mail-sign-in.js';
import { codeStandsIn, COVERED, sameCode, typedCode, withoutCode } from './typed-text.js';

// ── What is typed ───────────────────────────────────────────────────────────

interface Typed {
  readonly code: string;
  /** Written as a code is, not as a date, a price or a phone number: worth naming wherever it comes from. */
  readonly plainly: boolean;
  /** It goes into a field for a password, a sign-in code or a card. */
  readonly hidden: boolean;
  /** Its first and last step, in a sequence. */
  readonly steps?: readonly [number, number];
}

const typedAs = (value: string, hidden: boolean, steps?: readonly [number, number]): Typed[] => {
  const code = typedCode(value);
  if (code === undefined) return [];
  const plainly = code.length >= 6 && /\d/.test(code) && (/\p{L}/u.test(code) || /^\p{Nd}+$/u.test(value.trim()));
  return [{ code, plainly, hidden, ...(steps !== undefined ? { steps } : {}) }];
};

const isHidden = (read: unknown): boolean => (read as { protected?: unknown } | undefined)?.protected === true;

/** What this write types, as far as it could be a code. A sequence may type one sign at a time, into a box each or by
 *  the key: signs that follow one another are one text. */
const typedBy = (slug: string, input: unknown, target: HeldBrowserTarget | undefined): Typed[] => {
  if (input === null || typeof input !== 'object') return [];
  const call = input as { value?: unknown; steps?: unknown; page?: unknown };
  const name = stripCorePrefix(slug);
  if (name === 'dom-write') return typeof call.value === 'string' ? typedAs(call.value, isHidden(target)) : [];
  if (name !== 'dom-act') return [];
  const parsed = parseBrowserActSteps(call.steps, { page: call.page });
  if (!parsed.ok) return [];
  const read = target !== undefined && 'steps' in target ? target.steps : undefined;
  const found: Typed[] = [];
  let signs = '', hidden = false, from = 0;
  const joined = (to: number): void => {
    if (signs.length > 1) found.push(...typedAs(signs, hidden, [from, to]));
    signs = ''; hidden = false;
  };
  for (const [index, step] of parsed.steps.entries()) {
    const n = index + 1;
    const key = step.do === 'press' ? parseBridgeKey(step.key) : null;
    const sign = step.do === 'type' && step.value !== undefined && [...step.value].length === 1 ? step.value
      : key !== null && key.key.length === 1 && !key.ctrlKey && !key.metaKey && !key.altKey ? key.key : undefined;
    if (sign !== undefined && sign.trim() !== '') {
      if (signs === '') from = n;
      signs += sign;
      hidden ||= isHidden(read?.[index]);
      continue;
    }
    joined(index);
    if (step.do === 'type' && step.value !== undefined) found.push(...typedAs(step.value, isHidden(read?.[index]), [n, n]));
  }
  joined(parsed.steps.length);
  return found;
};

// ── Where it stands ─────────────────────────────────────────────────────────

export type MailboxOfEmails = Pick<Collection, 'slug' | 'list'>;

const HOUR_MS = 60 * 60_000;
/** Emails looked at for one question, the newest first. */
const MOST = 500;
export const LONGEST_BODY = 200_000;
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export interface Email { readonly slug: string; readonly record: CollectionRecord }

/** The emails that came in the last hour. ⚠ `received_at` is the email's own Date line on Gmail and IMAP, which its sender
 *  wrote: an email dated earlier is found by when Recued stored it. */
export const justCome = (mailboxes: readonly MailboxOfEmails[], now: number): Email[] => {
  const rows = new Map<string, Email>();
  for (const mailbox of mailboxes) {
    const { slug } = mailbox;
    for (const lately of [{ since: now - HOUR_MS }, { modified_since: now - HOUR_MS }]) {
      for (const record of mailbox.list({ platform: 'mail', slug, limit: MOST / 2, ...lately })) rows.set(`${slug}\n${record.record_id}`, { slug, record });
    }
  }
  return [...rows.values()]
    // Not what the owner wrote, nor their conversation with Recued by email.
    .filter(({ record: { hot_fields: fields } }) => fields.direction !== 'outbound' && fields.direction !== 'draft' && fields[MAIL_CHAT_CONVERSATION_FIELD] !== true)
    .sort((a, b) => b.record.received_at - a.record.received_at).slice(0, MOST);
};

export interface TypedSourceDeps {
  readonly mailboxes: () => readonly MailboxOfEmails[];
  /** An email's whole text, for one too long to stand in its row. */
  readonly readBody?: (record: CollectionRecord) => Promise<string | null>;
  /** Whether this server asked the owner this: its question by email says what is typed, and is no source of it. The id
   *  stands in the subject, which any sender can write, so it is looked up. */
  readonly isOwnAsk?: (ask_id: string) => Promise<boolean>;
  /** The owner's zone. */
  readonly timeZone?: () => string;
  readonly now?: () => number;
}

export interface TypedWrite {
  readonly slug: string;
  readonly input: unknown;
  /** The page and element, as read while the write waits. */
  readonly target?: HeldBrowserTarget;
  /** The pages this write's own reader has read, and how the question calls the reader. */
  readonly pages?: readonly PageRead[];
  readonly reader?: 'app' | 'chat' | 'run';
}

/** Where what is typed came from. */
export interface TypedOrigin {
  readonly sources: readonly TypedFromSource[];
  /** One of them is a sign-in code that has just come. */
  readonly sign_in_code: boolean;
  /** Its sender, when there is one, and the owner's mailbox confirmed that the email is theirs: "Always allow codes from …"
   *  goes by it. Never for a forged address, nor for a code read off a page. */
  readonly code_from?: string;
  /** The email of a sign-in code that goes into a field whose text the question does not show: the owner's card shows it from there. */
  readonly code_in?: NonNullable<TypedFromSource['email']>;
}

type Found = { readonly sign_in: boolean } & ({ readonly email: Email; readonly text: string } | { readonly page: PageRead });

const cut = (text: string, most: number): string => {
  const line = text.replace(/\s+/gu, ' ').trim(), signs = [...line];
  return signs.length > most ? `${signs.slice(0, most - 1).join('').trimEnd()}…` : line;
};

/** "10:42" for today, "23 December at 10:42" for any other day. */
const timeSaid = (at: number, now: number, timeZone: string | undefined): string => {
  const zone = timeZone !== undefined ? { timeZone } : {};
  const day = (time: number) => new Intl.DateTimeFormat('en-GB', { ...zone, day: 'numeric', month: 'long' }).format(time);
  const clock = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return day(at) === day(now) ? `at ${clock}` : `on ${day(at)} at ${clock}`;
};

const whichSaid = ({ code, steps }: Typed): string => {
  const noun = /^\d+$/.test(code) ? 'number' : 'code';
  if (steps === undefined) return `This ${noun}`;
  return steps[0] === steps[1] ? `The ${noun} in step ${steps[0]}` : `The ${noun} in steps ${steps[0]} to ${steps[1]}`;
};

/** "came by email at 10:42: “Your security code”, from no-reply@bank.example.", the code covered; its sender; and the sender
 *  again when the owner's mailbox confirmed that the email is theirs. For a code, what could not be confirmed is said too. */
export const cameByEmail = ({ record }: Email, code: string, { is_code, now, timeZone }: { readonly is_code: boolean; readonly now: number; readonly timeZone?: string | undefined }):
{ readonly words: string; readonly sender: string; readonly forged: boolean; readonly code_from?: string } => {
  const sender = aiAutomationAddressOf(record.hot_fields.from), check = storedSenderCheck(record.hot_fields[MAIL_SENDER_CHECK_FIELD]);
  const subject = cut(withoutCode(textOf(record.hot_fields.subject), code), 80);
  return {
    words: `came by email ${timeSaid(record.received_at, now, timeZone)}${subject !== '' ? `: “${subject}”` : ''}${sender !== '' ? `, from ${cut(sender, 100)}` : ''}.`
      + (check === 'fail' ? ' The sender’s address may be forged.' : is_code && check !== 'pass' ? ' Recued could not confirm the sender.' : ''),
    sender, forged: check === 'fail', ...(check === 'pass' && sender !== '' ? { code_from: sender } : {}),
  };
};

/** How much of an email a question shows around its code: what the code is for often stands after it. */
const SAYS_BEFORE = 120, SAYS_AFTER = 180;
/** What an email says around its code, the code covered: "your security code is •••. It confirms this payment: £1,940.00 to
 *  Larch & Sons Timber". Its opening, when the code stands in the subject alone. */
export const saysAroundCode = (text: string, code: string): string => {
  const MARK = '\uE000', read = withoutCode(withoutAddresses(text), code, MARK), at = read.indexOf(MARK);
  let from = Math.max(0, at - SAYS_BEFORE), to = Math.min(read.length, Math.max(at, 0) + SAYS_AFTER);
  if (from > 0) from = read.indexOf(' ', from) + 1;
  if (to < read.length) to = Math.max(read.lastIndexOf(' ', to), at + 1);
  return `${from > 0 ? '… ' : ''}${read.slice(from, to).trim()}${to < read.length ? ' …' : ''}`.replaceAll(MARK, COVERED);
};

const READ_BY = { app: 'this app read', chat: 'read in this chat', run: 'this run read' } as const;

/** Say where what this write types came from; undefined when it types nothing that stands in an email of the last hour, or
 *  on a page its reader has read. */
export type FindTypedOrigin = (write: TypedWrite) => Promise<TypedOrigin | undefined>;

export const createTypedOrigin = (deps: TypedSourceDeps): FindTypedOrigin => async (write) => {
  const typed = typedBy(write.slug, write.input, write.target);
  if (typed.length === 0) return undefined;
  const now = (deps.now ?? Date.now)();
  const found = new Map<string, Found>();
  const wanted = new Set(typed.map(({ code }) => code));
  /** A sign-in code's own email before any other the number stands in, and the newest of either. */
  const look = (subject: string, text: string, as: (sign_in: boolean) => Found): void => {
    for (const code of wanted) {
      const before = found.get(code);
      if (before?.sign_in === true || !codeStandsIn(`${subject}\n${text}`, code)) continue;
      const sign_in = standsAsSignInCode(subject, text, (written) => sameCode(code, written));
      if (before === undefined || sign_in) found.set(code, as(sign_in));
    }
  };
  for (const [index, email] of justCome(deps.mailboxes(), now).entries()) {
    // The server answers others in between.
    if (index % 50 === 49) await new Promise<void>((resolve) => { setImmediate(resolve); });
    const subject = textOf(email.record.hot_fields.subject), ask = extractAskId(subject);
    if (ask !== null && await deps.isOwnAsk?.(ask) === true) continue;
    const text = (email.record.body_inline ?? await deps.readBody?.(email.record) ?? '').slice(0, LONGEST_BODY);
    look(subject, text, (sign_in) => ({ sign_in, email, text }));
  }
  // An email Recued stores says more than the page it was read on, and opens.
  const typedOn = write.target !== undefined && 'origin' in write.target ? write.target.origin : undefined;
  for (const code of found.keys()) wanted.delete(code);
  for (const page of write.pages ?? []) {
    if (browserPassSiteOf(page.url) !== typedOn) look(page.title, page.text, (sign_in) => ({ sign_in, page }));
  }

  const sources: TypedFromSource[] = [];
  const senders = new Set<string | undefined>();
  let code_in: TypedOrigin['code_in'];
  for (const one of typed) {
    const from = found.get(one.code);
    if (from === undefined) continue;
    const code = from.sign_in || one.hidden;
    if (!code && !one.plainly) continue;
    const said = (text: string, most: number): string => cut(withoutCode(text, one.code), most);
    if ('page' in from) {
      if (code) senders.add(undefined);
      const title = said(from.page.title, 80), site = browserPassSiteOf(from.page.url);
      const host = site === undefined ? '' : new URL(site).host;
      sources.push({ words: `${whichSaid(one)} was on a page ${READ_BY[write.reader ?? 'run']} ${timeSaid(from.page.at, now, deps.timeZone?.())}`
        + `${title !== '' || host !== '' ? `: ${[title !== '' ? `“${title}”` : '', title !== '' && host !== '' ? `(${host})` : host].filter(Boolean).join(' ')}` : ''}.` });
      continue;
    }
    const { slug, record } = from.email;
    const { words, code_from } = cameByEmail(from.email, one.code, { is_code: code, now, timeZone: deps.timeZone?.() });
    if (code) senders.add(code_from);
    const written = one.hidden && from.sign_in ? theSignInCode(textOf(record.hot_fields.subject), from.text) : undefined;
    if (written !== undefined && sameCode(one.code, written)) code_in = { slug, record_id: record.record_id };
    sources.push({ words: `${whichSaid(one)} ${words}`, email: { slug, record_id: record.record_id }, ...(from.sign_in ? { says: saysAroundCode(from.text, one.code) } : {}) });
  }
  if (sources.length === 0) return undefined;
  const [sender] = senders;
  return { sources, sign_in_code: senders.size > 0, ...(senders.size === 1 && sender !== undefined ? { code_from: sender } : {}),
    ...(code_in !== undefined ? { code_in } : {}) };
};

/** What the owner had allowed before the code came, as the question says it: typing on the site, this run, or its recipe. */
const ALLOWED = { site: 'You let this run here without asking.', run: 'You said yes to this run.', recipe: 'You let this recipe run without asking.' };

/** What the question says of it. `asks`: it is a sign-in code, and no pass for its sender's codes stands. `allowed`: what else
 *  would have let it through, so the question says why it comes. */
export const typedFromOf = (origin: TypedOrigin, { asks, allowed }: { readonly asks: boolean; readonly allowed?: keyof typeof ALLOWED | undefined }): TypedFrom => ({
  sources: origin.sources.slice(0, TYPED_FROM_MAX),
  ...(asks ? { sign_in_code: true as const } : {}),
  ...(asks && allowed !== undefined ? { why: `${ALLOWED[allowed]} A sign-in code that has just come asks all the same.` } : {}),
  ...(origin.code_in !== undefined ? { code_in: origin.code_in } : {}),
});
