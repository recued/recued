/**
 * D-423 P1, line 2 — what a contract's page says about the emails that bring
 * sign-in codes and password links: whether this contract lets its app read the
 * owner's mail, how many such emails came lately, and what the app is told below
 * one (`mail-sign-in-line.ts`).
 *
 * The count is the owner's own mail read by the rule that writes the line
 * (`mail-sign-in.ts`), so the page and the line speak of the same emails. It is
 * *about* so many: by words, best effort.
 */

import { isContractActive, isStandingContractDefinition, signInMailChoice, type ContractDefinition, type SignInMailView } from '@recued/contracts';
import type { Collection } from './collections/types.js';
import { mailSignIn } from './mail-sign-in.js';

/** The Gmail pack's reads that hand an app an email's text, straight from Gmail. */
export const GMAIL_LIVE_READS = ['message.read', 'message.metadata.read', 'thread.read', 'thread.search'].map((op) => `recued-core.gmail.${op}`);

const DAY_MS = 24 * 3_600_000;
const DAYS = 30;
/** Emails read for one count, newest first; with more mail than that, fewer days are counted, and said. */
const MOST = 3_000;
const PAGE = 200;
/** A count holds for an hour: the page says "about". */
const KEPT_MS = 3_600_000;

type Mailbox = Pick<Collection, 'slug' | 'platform' | 'list'>;

const countLately = async (mailboxes: readonly Mailbox[], now: number): Promise<{ emails: number; days: number }> => {
  const since = now - DAYS * DAY_MS;
  let emails = 0, from = since;
  for (const mailbox of mailboxes) {
    let read = 0;
    let before: { received_at: number; record_id: string } | undefined;
    for (;;) {
      const page = mailbox.list({ platform: 'mail', slug: mailbox.slug, since, limit: PAGE, ...(before !== undefined ? { before } : {}) });
      for (const { hot_fields: fields, body_inline: body } of page) {
        if (fields.direction !== 'outbound' && mailSignIn(typeof fields.subject === 'string' ? fields.subject : '', body ?? '') !== null) emails += 1;
      }
      read += page.length;
      const last = page[page.length - 1];
      if (last === undefined || page.length < PAGE) break;
      if (read >= MOST / mailboxes.length) { from = Math.max(from, last.received_at); break; }
      before = { received_at: last.received_at, record_id: last.record_id };
      // The server answers others between two pages.
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
  }
  return { emails, days: Math.max(1, Math.round((now - from) / DAY_MS)) };
};

export interface SignInMailPage {
  /** Null for anything that is not a standing contract. */
  view(contract_id: string): Promise<SignInMailView | null>;
}

export const createSignInMailPage = (deps: {
  readonly contract: (contract_id: string) => ContractDefinition | null;
  /** Whether this contract lets its app read mail, by the switches that decide it. */
  readonly mayReadMail: (contract_id: string) => boolean;
  readonly mailboxes: () => readonly Mailbox[];
  readonly now?: () => number;
}): SignInMailPage => {
  const now = deps.now ?? Date.now;
  let kept: { readonly at: number; readonly of: string; readonly count: Promise<{ emails: number; days: number }> } | undefined;
  const lately = (mailboxes: readonly Mailbox[]) => {
    const at = now(), of = mailboxes.map(({ slug }) => slug).join('\n');
    if (kept === undefined || kept.of !== of || at - kept.at > KEPT_MS) kept = { at, of, count: countLately(mailboxes, at) };
    return kept.count;
  };
  return {
    async view(contract_id) {
      const contract = deps.contract(contract_id);
      if (contract === null || !isStandingContractDefinition(contract)) return null;
      const sign_in_mail = signInMailChoice(contract);
      if (!isContractActive(contract, now()) || !deps.mayReadMail(contract_id)) return { reads_mail: false, sign_in_mail };
      const mailboxes = deps.mailboxes();
      // A count that failed costs the page its number, not its line.
      const found = mailboxes.length === 0 ? undefined : await lately(mailboxes).catch(() => { kept = undefined; return undefined; });
      return { reads_mail: true, sign_in_mail, ...(found !== undefined ? { found } : {}) };
    },
  };
};
