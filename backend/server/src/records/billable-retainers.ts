import type Database from 'better-sqlite3';
import {
  isAssetDate, RECORDS_MAX_ID_BYTES, RpcError,
  type RecordsFriendlyRecord, type RetainerCloseRequest, type RetainerCloseReceipt, type RetainerEngagement,
  type RetainerEngagementPage, type RetainerMonthEntry, type RetainerMonthRequest, type RetainerMonthReview,
  type RetainerReminder, type RetainerSaveRequest,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import { resourceReviewHash } from '../resource-review.js';
import { BILLABLE_HOURS_OWNER, INVOICE_BOOK_OWNER, type RecordsStore } from './store.js';

const validMonth = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value) && isAssetDate(value + '-01');
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (): never => { throw new RpcError('resource_changed', 'This engagement, its terms, or its logged time changed. Review the month again.', 409); };
const unavailable = (): never => { throw new RpcError('not_configured', 'Install or restore Billable Hours to manage monthly retainers.', 503); };
const PAGE_SIZE = 100;
const MAX_MONTH_ENTRIES = 5_000;
const validInt = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;

type Snapshot = NonNullable<ReturnType<RecordsStore['reviewSnapshot']>>;

export function createBillableRetainers(deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'retainerLedger' | 'installedBinding' | 'getNamespace' | 'getNamespaceState' | 'reviewSnapshot' | 'ownerSearch' | 'execute'>;
  now?: () => number;
  timeZone?: () => string;
}) {
  const { db, records } = deps;
  const ledger = records.retainerLedger;
  const now = deps.now ?? Date.now;
  const currentMonth = () => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: deps.timeZone?.() ?? 'UTC',
      year: 'numeric', month: '2-digit' }).formatToParts(now());
    const year = parts.find(part => part.type === 'year')!.value;
    const month = parts.find(part => part.type === 'month')!.value;
    return year + '-' + month;
  };

  const hoursScope = () => {
    const scope = records.getNamespace(BILLABLE_HOURS_OWNER);
    if (!scope || scope.state.state !== 'ready') return unavailable();
    return scope;
  };

  const engagementView = ({ record, incarnation }: Snapshot, generation: number): RetainerEngagement | null => {
    const currency = text(record.currency).trim().toUpperCase();
    const label = text(record.label).trim();
    const client = text(record.client).trim();
    if (!label || !client || !/^[A-Z]{3}$/u.test(currency)) return null;
    return { id: record.id, label, client, currency,
      revision: resourceReviewHash([generation, incarnation, record._record.version, record._record.revision]) };
  };

  const readEngagement = (input: RetainerMonthRequest) => {
    if (!validMonth(input.month) || typeof input.engagement_id !== 'string' || !input.engagement_id
      || input.engagement_id.includes('\0') || Buffer.byteLength(input.engagement_id) > RECORDS_MAX_ID_BYTES) {
      return invalid('Choose an engagement and a calendar month.');
    }
    const scope = hoursScope();
    const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', input.engagement_id);
    const value = saved && engagementView(saved, scope.activation_generation);
    if (!saved || !value || value.revision !== input.engagement_revision) return changed();
    return { saved, value };
  };

  const monthEntries = (engagementId: string, month: string): RecordsFriendlyRecord[] => {
    const prefix = month + '-';
    const candidates: RecordsFriendlyRecord[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = records.ownerSearch({ owner: BILLABLE_HOURS_OWNER, entity: 'entry', limit: PAGE_SIZE, sort: 'worked_on',
        filters: { engagement_ref: 'engagement/' + encodeURIComponent(engagementId), billable: true,
          worked_on: { op: 'gte', value: prefix + '01' } }, ...(cursor ? { cursor } : {}) });
      for (const entry of page.records) {
        if (!text(entry.worked_on).startsWith(prefix)) return candidates;
        if (candidates.length >= MAX_MONTH_ENTRIES) {
          throw new RpcError('records_query_budget', 'This month has too many entries to close in one review.', 400);
        }
        candidates.push(entry);
      }
      if (!page.next_cursor) return candidates;
      cursor = page.next_cursor;
    }
  };

  const previouslyClaimed = (rows: RecordsFriendlyRecord[]): boolean => {
    if (rows.some(row => row.invoiced === true || !!text(row.invoice_ref))) return true;
    if (records.getNamespaceState(INVOICE_BOOK_OWNER)?.state !== 'ready') return false;
    // Old recipe runs could have made a pending item without finishing the
    // ledger claim. Include those source IDs before setting terms or closing.
    for (let i = 0; i < rows.length; i += PAGE_SIZE) {
      if (records.ownerSearch({ owner: INVOICE_BOOK_OWNER, entity: 'billable_item', limit: 1,
        filters: { source: 'hours', source_ref: { op: 'in', value: rows.slice(i, i + PAGE_SIZE).map(row => row.id) } } }).records.length) return true;
    }
    return false;
  };

  const inspectMonth = (input: RetainerMonthRequest, current: ReturnType<typeof readEngagement>): RetainerMonthReview => {
    const { month } = input;
    const { value: engagement, saved } = current;
    const completed = ledger.readSettlement(saved.incarnation, month);
    if (completed) return completed.review;
    const terms = ledger.terms(saved.incarnation, month);
    const rows = monthEntries(engagement.id, month);
    let covered = terms?.included_minutes ?? 0;
    let used = 0;
    let excess = 0;
    const rowsView: RetainerMonthEntry[] = [];
    for (const record of rows) {
      const minutes = record.minutes;
      if (!validInt(minutes, Number.MAX_SAFE_INTEGER - used)) {
        return invalid('Correct the logged minutes in this month before reviewing it.');
      }
      const included = Math.min(minutes, covered);
      used += minutes;
      covered -= included;
      excess += minutes - included;
      rowsView.push({ id: record.id, worked_on: text(record.worked_on), description: text(record.description),
        minutes, included_minutes: included, overage_minutes: terms ? minutes - included : 0 });
    }
    const cents = (BigInt(excess) * BigInt(terms?.overage_rate_cents ?? 0) + 30n) / 60n;
    if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return invalid('The calculated overage is too large for an invoice item.');
    const amount = Number(cents);
    const invoice = records.getNamespace(INVOICE_BOOK_OWNER);
    const itemBinding = records.installedBinding(INVOICE_BOOK_OWNER, 'billable_item', 'create');
    const warning = previouslyClaimed(rows)
      ? 'This month already has time claimed for ordinary billing. Choose an unbilled month for the retainer.'
      : terms && terms.currency !== engagement.currency
        ? 'This engagement’s currency changed. Save the terms for this month in the current currency.'
        : terms && amount > 0 && !itemBinding
          ? 'Install or restore Invoice Book to prepare this overage.'
          : undefined;
    const revision = resourceReviewHash([engagement.revision, month, terms, warning,
      rows.map(row => [row.id, records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', row.id)?.incarnation,
        row._record.version, row._record.revision]),
      invoice?.activation_generation, itemBinding]);
    return { engagement, month, revision, terms, entries: rowsView, used_minutes: used, remaining_minutes: covered,
      overage_minutes: terms ? excess : 0, overage_amount_cents: amount, warning,
      can_close: !!terms && !warning && month <= currentMonth() };
  };

  const review = db.transaction((input: RetainerMonthRequest) => inspectMonth(input, readEngagement(input)));

  return {
    engagements: db.transaction(({ cursor }: { cursor?: string }): RetainerEngagementPage => {
      const scope = hoursScope();
      if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 4096)) {
        return invalid('Choose a valid page of engagements.');
      }
      const page = records.ownerSearch({ owner: BILLABLE_HOURS_OWNER, entity: 'engagement',
        limit: 50, sort: '-_record.updated_at', ...(cursor ? { cursor } : {}) });
      const engagements = page.records.flatMap(row => {
        const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', row.id);
        const item = saved && engagementView(saved, scope.activation_generation);
        return item ? [item] : [];
      });
      return { engagements, current_month: currentMonth(), next_cursor: page.next_cursor };
    }).deferred,
    review: review.deferred,
    save: (input: RetainerSaveRequest): RetainerMonthReview => commitLocalTransaction(db, () => {
      const current = readEngagement(input);
      const { terms } = input;
      if (!terms || terms.starts_month !== input.month || !validInt(terms.included_minutes, 6_000_000)
        || !validInt(terms.overage_rate_cents, 100_000_000) || !validInt(terms.alert_percent, 100)) {
        return invalid('Enter included hours, a positive overage rate, and an alert percentage from 1 to 100.');
      }
      const before = inspectMonth(input, current);
      if (before.revision !== input.review_revision) return changed();
      if (input.month <= (ledger.lastClosedMonth(current.saved.incarnation) ?? '')) {
        return invalid('Choose a start month after the latest closed month.');
      }
      if (previouslyClaimed(monthEntries(input.engagement_id, input.month))) {
        return invalid('Choose a start month with no time already claimed for ordinary billing.');
      }
      ledger.saveTerms({ id: current.value.id, incarnation: current.saved.incarnation }, {
        starts_month: input.month, included_minutes: terms.included_minutes,
        overage_rate_cents: terms.overage_rate_cents, currency: current.value.currency, alert_percent: terms.alert_percent,
      });
      return inspectMonth(input, current);
    }),
    close: (input: RetainerCloseRequest): RetainerCloseReceipt => commitLocalTransaction(db, () => {
      const current = readEngagement(input);
      const { incarnation } = current.saved;
      const prior = ledger.readSettlement(incarnation, input.month);
      if (prior) {
        if (prior.request_revision !== input.review_revision) return changed();
        return prior.receipt;
      }
      const before = inspectMonth(input, current);
      if (before.revision !== input.review_revision) return changed();
      if (!before.can_close) return invalid(before.warning ?? 'Choose a month with active retainer terms to close.');
      const stamp = now();
      const receipt: RetainerCloseReceipt = { closed_at: stamp };
      if (before.overage_amount_cents > 0) {
        const binding = records.installedBinding(INVOICE_BOOK_OWNER, 'billable_item', 'create');
        if (!binding) return changed();
        const amount = before.overage_amount_cents / 100;
        const duration = Math.floor(before.overage_minutes / 60) + ' h ' + (before.overage_minutes % 60) + ' min';
        const { record } = records.execute({ binding, principal: 'user_self', cause: 'owner_retainer_close', args: { values: {
          description: 'Retainer overage · ' + current.value.label + ' · ' + input.month + ' · ' + duration,
          source: 'retainer', source_ref: resourceReviewHash([incarnation, input.month]), status: 'pending',
          client_contact: text(current.saved.record.client_contact), amount, quantity: 1, unit_price: amount,
          note: 'Approved overage for ' + input.month + ' (' + before.overage_minutes + ' minutes). Currency ' + current.value.currency + '.',
          occurred_on: input.month + '-01', created_at: new Date(stamp).toISOString(),
        } } }) as { record: RecordsFriendlyRecord };
        receipt.item_id = record.id;
      }
      ledger.settle(incarnation, input.month, { request_revision: input.review_revision,
        review: { ...before, can_close: false, closed: receipt }, receipt });
      return receipt;
    }),
    reminders: db.transaction((): RetainerReminder[] => {
      if (records.getNamespaceState(BILLABLE_HOURS_OWNER)?.state !== 'ready') return [];
      const month = currentMonth();
      const scope = hoursScope();
      const reminders: RetainerReminder[] = [];
      for (const candidate of ledger.reminderCandidates(month)) {
        const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', candidate.id);
        if (saved?.incarnation !== candidate.incarnation || saved.record.status !== 'active') continue;
        const engagement = engagementView(saved, scope.activation_generation);
        const terms = ledger.terms(candidate.incarnation, month);
        if (!engagement || !terms) continue;
        const threshold = Math.ceil(terms.included_minutes * terms.alert_percent / 100);
        const used = monthEntries(candidate.id, month).reduce((sum, entry) =>
          sum + (validInt(entry.minutes, Number.MAX_SAFE_INTEGER - sum) ? entry.minutes : 0), 0);
        if (used >= threshold) reminders.push({ engagement, month, used_minutes: used, included_minutes: terms.included_minutes });
      }
      return reminders;
    }).deferred,
    dismiss: (input: RetainerMonthRequest): { dismissed: true } => commitLocalTransaction(db, () => {
      const current = readEngagement(input);
      if (input.month !== currentMonth() || !ledger.terms(current.saved.incarnation, input.month)) return changed();
      ledger.dismissReminder(current.saved.incarnation, input.month);
      return { dismissed: true };
    }),
  };
}
export type BillableRetainers = ReturnType<typeof createBillableRetainers>;
