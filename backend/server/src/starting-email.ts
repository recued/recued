/** D-428 §5.3 (2026-12-25) — the email a run goes back to, and whether anything confirms who sent it.
 *
 *  Anyone can write any address as an email's sender, and a trigger on "an email from my supplier" goes by that address. It
 *  was ruled harmless while every change of an automation asked the owner (D-315 ruling 3). Since D-341 a recipe can hold a
 *  standing yes, so a forged email could start one that asks nobody. Now a run is told what the mailbox's server said of the
 *  sender (`MAIL_SENDER_CHECK_FIELD`), and without a pass no standing yes counts in it (`execute-handler.ts`): what asks,
 *  asks.
 *
 *  What a run goes back to: the email or the mail fact whose event started it, and the email its file came with; what
 *  another run went back to, when that run's end started it, or a work record or a pack's record that it wrote (the
 *  ledger keeps it); and an AI automation's case, by a milestone or a record of it.
 *  ⛔ Fail closed: an email that is gone, or that no mailbox can be told to hold, confirms nothing.
 *  ⚠ Not followed: what no ledger keeps (a contact or a file that a recipe made of such an email), and what another
 *  service made of one (a calendar's invitation, a CRM's record). */

import {
  MAIL_FACT_EVENT_PLATFORM, isLedgerRecordRef, readStartingEmail, workflowRecordOfEvent,
  type LedgerRecordRef, type MailCheckerPin, type RunLedgerEntry, type StartingEmail,
} from '@recued/contracts';
import { RUN_OUTCOME_PLATFORM } from '@recued/warehouse-events';

import { mailAttachmentEmailIn } from './collections/mail/mail-attachment-source-id.js';
import { MAIL_SENDER_CHECK_FIELD, storedSenderCheck, type MailCollection } from './collections/mail/mail-collection.js';
import type { CollectionRegistry } from './collections/registry.js';
import { triggerEmailRefOf } from './owner-ask-advice.js';

type EmailRef = { readonly slug: string | null; readonly record_id: string };

export interface StartingEmailDeps {
  readonly registry: Pick<CollectionRegistry, 'get' | 'list'>;
  /** How far the owner's pin of an IMAP mailbox's sender check is (D-410 ruling 28), by its address. */
  readonly checkerPin: (account_email: string) => MailCheckerPin['state'] | undefined;
  /** An AI automation's case: `forged` when a message in it failed its check, and its newest email. Undefined for a case
   *  that no email is behind (a comment's), or that is gone. */
  readonly caseEmail: (case_id: string) => { readonly forged: boolean; readonly email: EmailRef } | undefined;
  /** The case whose record started a run, directly or through other rules' runs (`aiAutomationCaseOfRun`). */
  readonly caseOfRun: (run_id: string) => string | undefined;
  /** What runs nobody watched wrote to a record, each with the email it went back to when nothing confirms its sender. */
  readonly writesOf: (record: LedgerRecordRef) => readonly RunLedgerEntry[];
}

export interface StartingEmailReader {
  /** By the event that started the run. Undefined: no email did. */
  ofEvent(context: unknown): StartingEmail | undefined;
  /** By the record that started it. ⚠ Read at the first write that a standing yes could let through, not as the run
   *  starts: a record is entered in the ledger just after the write that sends its event (`run-case.ts`). */
  ofRecord(run_id: string, context: unknown): StartingEmail | undefined;
}

const CASE_PLATFORM = 'case';
const WORK_CHANGES: ReadonlySet<unknown> = new Set(['created', 'updated', 'completed']);
/** A work record's event is an envelope (`triggerEventContext`); a pack's record's watcher hands the run the change itself. */
type RecordEvent = { readonly kind?: unknown; readonly payload?: { readonly at?: unknown }; readonly cause?: unknown };

/** Since when a run's write of a record counts, by the event about the record. A run's own write is in the ledger from that
 *  moment or just after, so where there is none since, someone else made the change: by hand, or from a chat or an app.
 *  ⛔ 0, whenever it was written: a day that came (`overdue`) changed nothing, and a pack's record's event says whether the
 *  owner changed it on its page (`cause`), not when. */
const changedSince = (event: RecordEvent | undefined): number =>
  (typeof event?.cause === 'string' && event.cause !== 'recipe' ? Infinity
    : WORK_CHANGES.has(event?.kind) && typeof event?.payload?.at === 'number' ? event.payload.at : 0);

export const createStartingEmailReader = (deps: StartingEmailDeps): StartingEmailReader => {
  const attachmentEmail = mailAttachmentEmailIn(deps.registry);

  const emailOf = ({ slug, record_id }: EmailRef): StartingEmail => {
    const mailbox = slug === null ? undefined : deps.registry.get('mail', slug) as MailCollection | undefined;
    const hot = mailbox?.get(record_id)?.hot_fields;
    if (mailbox === undefined || hot === undefined) return 'unknown';
    // The owner's own, by the provider's record of it. ⛔ Never by its sender line: one that came in with it says so.
    if (hot.direction === 'draft' || (hot.direction === 'outbound' && hot.came_in !== true)) return 'confirmed';
    const check = storedSenderCheck(hot[MAIL_SENDER_CHECK_FIELD]);
    if (check !== 'unknown') return check === 'pass' ? 'confirmed' : 'failed';
    if (mailbox.provider.kind !== 'imap') return 'unknown';
    // Pinned, or its server was found to check nobody (`no_stamp`): there is nothing the owner can still do there.
    const pin = deps.checkerPin(mailbox.accountEmail);
    return pin === 'pinned' || pin === 'no_stamp' ? 'unknown' : 'not_pinned';
  };

  const caseOf = (case_id: string): StartingEmail | undefined => {
    const found = deps.caseEmail(case_id);
    return found === undefined ? undefined : found.forged ? 'failed' : emailOf(found.email);
  };

  return {
    ofEvent(context) {
      const payload = (context as { event?: { payload?: Record<string, unknown> } } | null | undefined)?.event?.payload;
      if (payload === null || typeof payload !== 'object') return undefined;
      const { platform, slug, record_id } = payload;
      if (platform === RUN_OUTCOME_PLATFORM) {
        return readStartingEmail((payload.record as { starting_email?: unknown } | undefined)?.starting_email);
      }
      if (platform === 'mail' || platform === MAIL_FACT_EVENT_PLATFORM) {
        const email = triggerEmailRefOf(context);
        return email === null ? 'unknown' : emailOf(email);
      }
      if (typeof record_id !== 'string' || typeof slug !== 'string') return undefined;
      if (platform === CASE_PLATFORM) return caseOf(record_id);
      const file = platform === 'file' ? deps.registry.get('file', slug)?.get(record_id) : undefined;
      const email = file === undefined || file === null ? undefined : attachmentEmail(file.source_id);
      return email === undefined ? undefined : emailOf(email);
    },
    ofRecord(run_id, context) {
      const event = (context as { event?: RecordEvent } | null | undefined)?.event;
      const record = workflowRecordOfEvent(event?.payload ?? event), since = changedSince(event);
      const doubt = isLedgerRecordRef(record)
        ? deps.writesOf(record).find((write) => write.starting_email !== undefined && write.at >= since)?.starting_email : undefined;
      if (doubt !== undefined) return doubt;
      const case_id = deps.caseOfRun(run_id);
      return case_id === undefined ? undefined : caseOf(case_id);
    },
  };
};
