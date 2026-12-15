import type Database from 'better-sqlite3';
import { createMailSendClaimStore } from './storage/mail-send-claim-store.js';
import { QuoteSignoffError } from './quote-signoff-service.js';

const exists = (db: Database.Database,table: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
const uncertain = (db: Database.Database,reference: string) => {
  const claim = createMailSendClaimStore(db).get(reference);
  return Boolean(claim && !['sent','confirmed','reconciled','not_sent','released'].includes(claim.status));
};
/** An account follow-up owns linked invoices until paused, including after Send.
 * Historical reservations also fence invoices while an email outcome is unknown.
 * A job's balance invoice has an id of its own, no sign-off's: its account is its job's, whose statement lists it. */
export const accountReminderOwnsInvoice = (db: Database.Database,signoffId: string): boolean => {
  if (!exists(db,'customer_account_payment_reminders')) return false;
  const balance = exists(db,'quote_signoff_balance_invoices')
    ? db.prepare('SELECT job_id FROM quote_signoff_balance_invoices WHERE target_id=?').get(signoffId) as { job_id: string } | undefined
    : undefined;
  if (db.prepare(`SELECT 1 FROM quote_signoffs s
    JOIN customer_account_jobs j ON j.job_id=COALESCE(json_extract(s.plan_json,'$.addition.root_signoff_id'),s.signoff_id)
    JOIN customer_account_payment_reminders r ON r.account_id=j.account_id
    WHERE s.signoff_id=? AND r.due_at IS NOT NULL LIMIT 1`).get(balance?.job_id ?? signoffId)) return true;
  const reserved = db.prepare('SELECT reference FROM customer_account_payment_reminder_invoices WHERE signoff_id=?')
    .all(signoffId) as Array<{ reference: string }>;
  return reserved.some(row => uncertain(db,row.reference));
};
/** D-410 slice 12b (the owner, 2026-12-12: "yes") — an Invoice Book invoice whose payment follow-up is the owner's, in
 * Reception → Customer jobs. Each invoice a job issues is `quote_signoff_<id>`, by its own id there: the job's, an
 * addition's, or its balance's (an id of its own). Its own payment reminder has a date (scheduled, due or sent, until
 * paused) or an earlier one's email outcome is unknown; or its job's account follow-up owns it. The AI automation's
 * payment reminders leave such an invoice to that follow-up. */
export const customerFollowUpOwnsInvoice = (db: Database.Database,invoiceId: string): boolean => {
  if (!invoiceId.startsWith('quote_signoff_')) return false;
  const id = invoiceId.slice('quote_signoff_'.length);
  if (accountReminderOwnsInvoice(db,id)) return true;
  // A balance's account is its job's (above). Its job's earlier account email whose outcome is unknown, about the
  // job's other invoices, holds it too: another email about that job waits until it is known.
  const balance = exists(db,'quote_signoff_balance_invoices')
    ? db.prepare('SELECT job_id FROM quote_signoff_balance_invoices WHERE target_id=?').get(id) as { job_id: string } | undefined
    : undefined;
  if (balance !== undefined && accountReminderOwnsInvoice(db,balance.job_id)) return true;
  if (!exists(db,'quote_payment_reminders')) return false;
  const own = db.prepare('SELECT due_at,last_draft_reference FROM quote_payment_reminders WHERE signoff_id=?').get(id) as
    { due_at: number | null;last_draft_reference: string | null } | undefined;
  return own !== undefined && (own.due_at !== null || (own.last_draft_reference !== null && uncertain(db,own.last_draft_reference)));
};
export const assertNoUncertainInvoiceReminders = (db: Database.Database,signoffIds: string[],except?: string): void => {
  if (!signoffIds.length) return;
  const marks = signoffIds.map(() => '?').join(',');
  const references: string[] = [];
  if (exists(db,'quote_payment_reminders')) {
    const rows = db.prepare(`SELECT last_draft_reference AS reference FROM quote_payment_reminders WHERE signoff_id IN (${marks}) AND last_draft_reference IS NOT NULL`)
      .all(...signoffIds) as Array<{ reference: string }>;
    references.push(...rows.map(row => row.reference));
  }
  const rows = db.prepare(`SELECT DISTINCT reference FROM customer_account_payment_reminder_invoices WHERE signoff_id IN (${marks})`)
    .all(...signoffIds) as Array<{ reference: string }>;
  references.push(...rows.map(row => row.reference));
  if (references.some(reference => reference !== except && uncertain(db,reference))) {
    throw new QuoteSignoffError('customer_account_payment_reminder_uncertain','Check the previous payment reminder email outcome in Mail before scheduling or sending another.');
  }
};
