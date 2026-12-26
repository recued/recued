/**
 * D-423 P3c — the sign-in code a browser step waits for, from an email that has just come.
 *
 * A step that needs one names the kind and never the code (D-335 slice Z), and Recued asks the owner for it. When it came by
 * email, the question shows it, and one tap types it.
 *
 * It is offered only where nothing is left to guess: the newest code of the last fifteen minutes for this page, one code in
 * its email, not typed anywhere yet, and the page the sender's own (`isSendersSite`). A page that passes itself off as a
 * bank's asks for the bank's code too, and a second payment asks before its own code has come: there the question names the
 * email and says why it offers nothing, and the owner types what they want by hand.
 *
 * ⛔ The digits stand in no question's text, run, chat, log or audit row. The owner's card reads them from the email when it is
 * drawn (`codeIn`).
 */

import { browserActStepMayMove, isSendersSite, parseBrowserActSteps, stripCorePrefix, type TypedFrom, type TypedFromSource } from '@recued/contracts';
import { extractAskId } from '@recued/notification';
import type { Collection } from './collections/types.js';
import { theSignInCode } from './mail-sign-in.js';
import { cameByEmail, justCome, LONGEST_BODY, saysAroundCode, textOf, type Email, type TypedSourceDeps } from './mail-typed-source.js';
import { asTyped, typedCode } from './typed-text.js';

/** Such a code is rarely good for longer. */
const FRESH_MS = 15 * 60_000;
/** How long a question waits for a code that is still on its way, before it asks without one. */
export const CODE_ON_ITS_WAY_MS = 8_000;
const EVERY_MS = 500;
/** Between two requests to the mailboxes to look now: Gmail and Outlook are read every 30 seconds otherwise. */
const LOOK_EVERY_MS = 4_000;
/** What became of a code, and what a yes covers, is kept as long as a question may stay open over a night. */
const KEPT_MS = 24 * 60 * 60_000;

export type EmailRef = NonNullable<TypedFromSource['email']>;
export const emailRefKey = ({ slug, record_id }: EmailRef): string => `${slug}\n${record_id}`;

export interface OfferedCode {
  /** As the page's field takes it. */
  readonly code: string;
  readonly email: EmailRef;
  /** "came by email at 10:42: “Your security code”, from security@bank.example." */
  readonly came: string;
  /** What the email says around the code, the code covered: what it is for. */
  readonly says: string;
  /** The sender, confirmed by the owner's mailbox: a standing yes to their codes here goes by it. */
  readonly code_from?: string;
  /** The owner stopped at it before. It is offered again, and no standing yes types it. */
  readonly stopped?: true;
}

export interface FoundCode {
  readonly offer?: OfferedCode;
  /** The newest code, where it is not offered: this page is not its sender's, or it has been typed already. */
  readonly named?: TypedFromSource;
}

export interface EmailedCodes {
  /** The newest code for a page on `origin`, waiting up to `ms` for one that is still on its way. */
  find(origin: string, options?: { readonly ms?: number; readonly signal?: AbortSignal | undefined }): Promise<FoundCode>;
  /** Have the mailboxes look for new email now. */
  lookNow(): void;
  /** The code in this email as it is now, for the owner's card. */
  codeIn(email: EmailRef): Promise<string | undefined>;
  /** This text was typed into a page, by whoever: if it is a code, it is used, and offered no more. */
  typed(text: string): void;
  /** The owner stopped at the question that offered this email's code. */
  stopped(email: EmailRef): void;
  /** The question for a held step of this run showed this code: its yes types it there, on that site. None: it showed no code. */
  cover(run_id: string, origin: string, offer: OfferedCode | undefined): void;
  /** The code such a yes covers, once: unless a newer one has come since, or it has been typed. */
  covered(run_id: string, origin: string): Promise<OfferedCode | undefined>;
}

export interface EmailedCodesDeps extends Omit<TypedSourceDeps, 'mailboxes'> {
  readonly mailboxes: () => ReadonlyArray<Pick<Collection, 'slug' | 'list' | 'get' | 'lookNow'>>;
}

/** What a question says of the code it offers. `step`: the one of a held sequence that types it. */
export const offeredFrom = ({ email, came, says }: OfferedCode, step?: number): TypedFrom => ({
  sources: [{ words: `${step !== undefined ? `The sign-in code for step ${step}` : 'It'} ${came}`, email, ...(says !== '' ? { says } : {}) }],
  code_in: email, ...(step !== undefined ? { step } : {}),
});

/** The step of a held sequence whose sign-in code its question may show: its one such step, on the page as it is now. ⛔ None
 *  when a step before it may send a form or load a page: that may have the site send a new code. */
export const codeStepOf = (slug: string | undefined, input: unknown): number | undefined => {
  if (slug === undefined || stripCorePrefix(slug) !== 'dom-act' || input === null || typeof input !== 'object') return undefined;
  const call = input as { steps?: unknown; page?: unknown }, parsed = parseBrowserActSteps(call.steps, { page: call.page });
  if (!parsed.ok) return undefined;
  const wanting = parsed.steps.flatMap((step, index) => (step.do === 'type' && step.secret === 'sign-in code' ? [index] : []));
  return wanting.length === 1 && !parsed.steps.slice(0, wanting[0]).some(browserActStepMayMove) ? wanting[0]! + 1 : undefined;
};

const pause = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal?.aborted === true) return resolve();
  const done = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

export const createEmailedCodes = (deps: EmailedCodesDeps): EmailedCodes => {
  const now = (): number => (deps.now ?? Date.now)();
  /** What each email holds: a question open for minutes looks every two seconds, and reads only what is new. */
  const read = new Map<string, { readonly at: number; readonly modified_at: number; readonly code?: { readonly written: string; readonly signs: string; readonly says: string } }>();
  /** By its signs: a code the app or the owner typed is used up like one Recued typed, also when its email comes after. */
  const typed = new Map<string, { readonly at: number }>();
  const stopped = new Map<string, { readonly at: number }>();
  const covers = new Map<string, { readonly at: number; readonly offer: OfferedCode }>();
  const keep = <T extends { readonly at: number }>(kept: Map<string, T>, key: string, one: T): void => {
    for (const [old, { at }] of kept) if (at < now() - KEPT_MS) kept.delete(old);
    kept.set(key, one);
  };
  const bodyOf = async ({ record }: Pick<Email, 'record'>): Promise<string> =>
    (record.body_inline ?? await deps.readBody?.(record) ?? '').slice(0, LONGEST_BODY);
  const codeOf = async ({ slug, record }: Email) => {
    const key = emailRefKey({ slug, record_id: record.record_id }), before = read.get(key);
    if (before?.modified_at === record.modified_at) return before.code;
    const subject = textOf(record.hot_fields.subject), ask = extractAskId(subject);
    const own = ask !== null && await deps.isOwnAsk?.(ask) === true;
    const body = own ? '' : await bodyOf({ record });
    const written = own ? undefined : theSignInCode(subject, body), signs = written === undefined ? undefined : typedCode(written);
    const code = written === undefined || signs === undefined ? undefined : { written, signs, says: saysAroundCode(body, signs) };
    keep(read, key, { at: now(), modified_at: record.modified_at, ...(code !== undefined ? { code } : {}) });
    return code;
  };

  /** `newest`: the email of the newest code for this page, offered or not. */
  const look = async (origin: string): Promise<FoundCode & { readonly newest?: string }> => {
    const at = now(), host = new URL(origin).hostname;
    let named: TypedFromSource | undefined;
    for (const [index, email] of justCome(deps.mailboxes(), at).entries()) {
      if (email.record.received_at < at - FRESH_MS) break;
      // The server answers others in between.
      if (index % 50 === 49) await new Promise<void>((resolve) => { setImmediate(resolve); });
      const code = await codeOf(email);
      if (code === undefined) continue;
      const { words: came, code_from, sender, forged } = cameByEmail(email, code.signs, { is_code: true, now: at, timeZone: deps.timeZone?.() });
      const ref = { slug: email.slug, record_id: email.record.record_id }, newest = emailRefKey(ref);
      const notOffered = (why: string): TypedFromSource => ({ words: `The newest sign-in code ${came} ${why}`, email: ref });
      if (forged || !isSendersSite(sender, host)) {
        named ??= notOffered(`Recued does not offer it here${forged ? '' : ', because this page is not that sender’s'}.`);
        continue;
      }
      if (typed.has(code.signs)) return { named: notOffered('It has been typed already, so Recued does not offer it again.'), newest };
      return { newest, offer: { code: asTyped(code.written), email: ref, came, says: code.says,
        ...(code_from !== undefined ? { code_from } : {}), ...(stopped.has(newest) ? { stopped: true as const } : {}) } };
    }
    return named !== undefined ? { named } : {};
  };
  const lookNow = (): void => { for (const mailbox of deps.mailboxes()) mailbox.lookNow?.(); };

  return {
    lookNow,
    async find(origin, { ms = 0, signal } = {}) {
      const until = now() + ms;
      let looked = -Infinity;
      for (;;) {
        const found = await look(origin), left = until - now();
        if ((found.offer !== undefined && found.offer.stopped !== true) || left <= 0 || signal?.aborted === true || deps.mailboxes().length === 0) return found;
        if (now() - looked >= LOOK_EVERY_MS) {
          looked = now();
          lookNow();
        }
        await pause(Math.min(EVERY_MS, left), signal);
      }
    },
    async codeIn(email) {
      const record = deps.mailboxes().find(({ slug }) => slug === email.slug)?.get(email.record_id);
      const code = record === undefined || record === null ? undefined : await codeOf({ slug: email.slug, record });
      return code === undefined ? undefined : asTyped(code.written);
    },
    typed(text) {
      const signs = typedCode(text);
      if (signs !== undefined) keep(typed, signs, { at: now() });
    },
    stopped(email) { keep(stopped, emailRefKey(email), { at: now() }); },
    cover(run_id, origin, offer) {
      if (offer === undefined) covers.delete(`${run_id}\n${origin}`);
      else keep(covers, `${run_id}\n${origin}`, { at: now(), offer });
    },
    async covered(run_id, origin) {
      const key = `${run_id}\n${origin}`, offer = covers.get(key)?.offer;
      covers.delete(key);
      if (offer === undefined || typed.has(typedCode(offer.code) ?? '')) return undefined;
      const { newest } = await look(origin);
      return newest === undefined || newest === emailRefKey(offer.email) ? offer : undefined;
    },
  };
};
