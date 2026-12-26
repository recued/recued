import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECORDS_MAX_ID_BYTES, RECORDS_MAX_PAGE_SIZE, RECORDS_MAX_SEARCH_ROWS, RpcError, isAssetDate, isRecordsExecutionBinding,
  RECUED_BUILTIN_SOURCE_ID,
  type IngredientManifest, type InvoiceHoursApplyRequest, type InvoiceHoursApplyResult, type InvoiceHoursEngagement,
  type InvoiceHoursEngagementPage, type InvoiceHoursRange, type InvoiceHoursReview, type InvoiceHoursReviewRequest,
  type InvoiceHoursRow, type RecordsAction, type RecordsExecutionBinding, type RecordsFriendlyRecord, type RecordsPackRef,
  type UnbilledEngagement, type UnbilledHoursOverview,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { BILLABLE_HOURS_OWNER, INVOICE_BOOK_OWNER, type RecordsStore } from './store.js';

const PAGE_SIZE = 50;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const revision = /^[a-f0-9]{64}$/u;
const requestId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const isId = (value: unknown): value is string => typeof value === 'string' && !!value
  && Buffer.byteLength(value) <= RECORDS_MAX_ID_BYTES && !value.includes('\0');
const text = (value: unknown) => typeof value === 'string' ? value : '';
const engagementRef = (id: string) => 'engagement/' + encodeURIComponent(id);
// Invoice Book rounds each line independently, including in the overview.
const lineCents = (minutes: number, rate: number) => Math.round(minutes * rate / 60 * 100);
const stale = (): never => { throw new RpcError('resource_changed', 'The engagement or its selected time changed. Review the hours again.', 409); };
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const unavailable = (): never => { throw new RpcError('not_configured', 'Install or update Invoice Book and Billable Hours to review hours here.', 503); };
const checkRange = ({ engagement_id, from, through }: InvoiceHoursRange) => {
  if (!isId(engagement_id) || !isAssetDate(from) || !isAssetDate(through) || from > through) {
    invalid('Choose an engagement and a valid date range.');
  }
};
const checkCursor = (cursor?: string): void => {
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 4096)) invalid('Choose a valid page.');
};

type Snapshot = NonNullable<ReturnType<RecordsStore['reviewSnapshot']>>;

/** Owner-confirmed selection over the same records used by Pull billable hours. */
export const createInvoiceHoursReview = (deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'getNamespaceState' | 'getNamespace' | 'reviewSnapshot' | 'ownerSearch' | 'ownerUnbilledTime' | 'execute' | 'retainerLedger'>;
  manifest: (owner: RecordsPackRef) => IngredientManifest | null | undefined;
  work?: Pick<WorkEntityStore, 'readTask'>;
  now?: () => number;
}) => {
  const { db, records } = deps;
  db.exec(`CREATE TABLE IF NOT EXISTS invoice_hours_review_receipts (
    request_id TEXT PRIMARY KEY,
    input_hash TEXT NOT NULL,
    result TEXT NOT NULL
  ) WITHOUT ROWID`);
  const receipt = db.prepare('SELECT input_hash,result FROM invoice_hours_review_receipts WHERE request_id=?');
  const saveReceipt = db.prepare('INSERT INTO invoice_hours_review_receipts (request_id,input_hash,result) VALUES (?,?,?)');

  const binding = (owner: RecordsPackRef, entity: string, action: RecordsAction): RecordsExecutionBinding => {
    const state = records.getNamespaceState(owner);
    if (state?.state !== 'ready') return unavailable();
    const operations = Object.values(deps.manifest(owner)?.surfaces?.records?.executes ?? {});
    return operations.find((op): op is RecordsExecutionBinding =>
      isRecordsExecutionBinding(op) && op.owner.publisher === owner.publisher && op.owner.pack_slug === owner.pack_slug
      && op.entity === entity && op.action === action && op.pack_version === state.version
      && op.declaration_hash === state.declaration_hash && op.storage_schema_hash === state.storage_schema_hash) ?? unavailable();
  };
  const packs = () => {
    const create = binding(INVOICE_BOOK_OWNER, 'billable_item', 'create');
    const claim = binding(BILLABLE_HOURS_OWNER, 'entry', 'update');
    const invoice = records.getNamespace(INVOICE_BOOK_OWNER);
    const hours = records.getNamespace(BILLABLE_HOURS_OWNER);
    if (!invoice || !hours) return unavailable();
    const stamp = [invoice.activation_generation, hours.activation_generation, create, claim];
    return { create, claim, stamp };
  };

  const existingItem = (entryId: string) => records.ownerSearch({
    owner: INVOICE_BOOK_OWNER, entity: 'billable_item', filters: { source: 'hours', source_ref: entryId }, limit: 1,
  }).records.length > 0;

  const engagementFrom = (saved: Snapshot, stamp: unknown): InvoiceHoursEngagement | null => {
    const { record, incarnation } = saved;
    const rate = record.rate_per_hour;
    const currency = text(record.currency).trim().toUpperCase();
    const label = text(record.label);
    const client = text(record.client);
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || !/^[A-Z]{3}$/u.test(currency)
      || !label.trim() || !client.trim()) return null;
    const contact = text(record.client_contact).trim();
    return { id: record.id, label, client, ...(contact ? { client_contact: contact } : {}), currency, rate_per_hour: rate,
      revision: digest([stamp, record.id, incarnation, record._record.version, record._record.revision]) };
  };

  const readEngagement = ({ engagement_id, through }: InvoiceHoursRange, stamp: unknown): InvoiceHoursEngagement => {
    const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', engagement_id);
    const firstRetainerMonth = saved && records.retainerLedger.firstMonth(saved.incarnation);
    if (firstRetainerMonth && through.slice(0, 7) >= firstRetainerMonth) {
      throw new RpcError('bad_request', 'This range includes a retainer month. Prepare its overage in Billable Hours → Monthly retainers.', 400);
    }
    return (saved && engagementFrom(saved, stamp)) ?? stale();
  };

  const taskLabel = (ref: unknown): string => {
    const value = text(ref);
    const native = /^recued\/task\/(.+)\/(\d+)$/u.exec(value);
    if (!native) return value;
    const task = deps.work?.readTask(native[1]!);
    return task?.created_at === Number(native[2]) && task.source_id === RECUED_BUILTIN_SOURCE_ID('task')
      && task.deleted_at == null ? task.title : native[1]!;
  };

  const rowFrom = (saved: Snapshot, engagement: InvoiceHoursEngagement, { from, through }: InvoiceHoursRange): InvoiceHoursRow | null => {
    const { record, incarnation } = saved;
    const { worked_on, minutes } = record;
    if (record.engagement_ref !== engagementRef(engagement.id) || record.billable !== true
      || record.invoiced === true || text(record.invoice_ref) || !isAssetDate(worked_on) || worked_on < from || worked_on > through
      || typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null;
    const amount_cents = lineCents(minutes, engagement.rate_per_hour);
    if (!Number.isSafeInteger(amount_cents)) return null;
    const task = taskLabel(record.task_ref);
    return { id: record.id, worked_on, task, description: text(record.description), minutes, amount_cents,
      revision: digest([engagement.revision, record.id, incarnation, record._record.version, record._record.revision, task]) };
  };

  return {
    unbilled({ through }: { through: string }): UnbilledHoursOverview {
      if (!isAssetDate(through)) return invalid('Choose a valid day for the unbilled hours overview.');
      return db.transaction(() => {
        const { stamp } = packs();
        const engagements: UnbilledEngagement[] = [];
        const totals = new Map<string, UnbilledHoursOverview['totals'][number]>();
        const month = through.slice(0, 7);
        let has_retainer_time = false, unpriced_entries = 0;
        const groups = new Map<string, {
          engagement: InvoiceHoursEngagement | null; firstRetainer: string | undefined; row?: UnbilledEngagement;
        }>();
        for (const { engagement_id: id, worked_on, minutes } of records.ownerUnbilledTime(through)) {
          let group = groups.get(id);
          if (!group) {
            if (groups.size >= RECORDS_MAX_SEARCH_ROWS) {
              throw new RpcError('records_query_budget', 'Too many engagements to total. Review one engagement at a time.', 400);
            }
            const saved = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', id);
            group = { engagement: saved && engagementFrom(saved, stamp),
              firstRetainer: saved ? records.retainerLedger.firstMonth(saved.incarnation) : undefined };
            groups.set(id, group);
          }
          if (group.firstRetainer && worked_on.slice(0, 7) >= group.firstRetainer) {
            has_retainer_time = true;
            continue;
          }
          if (!group.engagement) { unpriced_entries++; continue; }
          const { client, label, currency, rate_per_hour } = group.engagement;
          const amount = lineCents(minutes, rate_per_hour);
          if (!Number.isSafeInteger(amount) || !isAssetDate(worked_on)) { unpriced_entries++; continue; }
          const row = group.row ??= { engagement_id: id, client, label, currency, from: worked_on, through: worked_on,
            minutes: 0, amount_cents: 0, prior_months_cents: 0 };
          if (worked_on < row.from) row.from = worked_on;
          if (worked_on > row.through) row.through = worked_on;
          row.minutes += minutes;
          row.amount_cents += amount;
          if (worked_on.slice(0, 7) < month) row.prior_months_cents += amount;
        }
        for (const { row } of groups.values()) {
          if (!row) continue;
          const total = totals.get(row.currency) ?? { currency: row.currency, amount_cents: 0, prior_months_cents: 0 };
          total.amount_cents += row.amount_cents;
          total.prior_months_cents += row.prior_months_cents;
          if (!Number.isSafeInteger(total.amount_cents)) return invalid('The amount is too large to total. Review individual engagements.');
          totals.set(row.currency, total);
          engagements.push(row);
        }
        // Oldest first so a forgotten engagement surfaces before recent work.
        engagements.sort((a, b) => a.from.localeCompare(b.from) || a.client.localeCompare(b.client)
          || a.label.localeCompare(b.label) || a.engagement_id.localeCompare(b.engagement_id));
        return { through, engagements, has_retainer_time, unpriced_entries,
          totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)) };
      })();
    },

    engagements({ cursor }: { cursor?: string }): InvoiceHoursEngagementPage {
      checkCursor(cursor);
      return db.transaction(() => {
        const { stamp } = packs();
        const page = records.ownerSearch({ owner: BILLABLE_HOURS_OWNER, entity: 'engagement',
          limit: PAGE_SIZE, sort: '-_record.updated_at', ...(cursor ? { cursor } : {}) });
        const engagements = page.records.flatMap(record => {
          const snapshot = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'engagement', record.id);
          const engagement = snapshot && engagementFrom(snapshot, stamp);
          return engagement ? [engagement] : [];
        });
        return { engagements, ...(page.next_cursor ? { next_cursor: page.next_cursor } : {}) };
      })();
    },

    review(input: InvoiceHoursReviewRequest): InvoiceHoursReview {
      checkRange(input);
      checkCursor(input.cursor);
      return db.transaction(() => {
        const engagement = readEngagement(input, packs().stamp);
        const page = records.ownerSearch({
          owner: BILLABLE_HOURS_OWNER, entity: 'entry', sort: 'worked_on', limit: PAGE_SIZE,
          filters: { engagement_ref: engagementRef(engagement.id), billable: true,
            invoiced: { op: 'ne', value: true }, worked_on: { op: 'gte', value: input.from } },
          ...(input.cursor ? { cursor: input.cursor } : {}),
        });
        const entries = page.records.flatMap(record => {
          const snapshot = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', record.id);
          const row = snapshot && rowFrom(snapshot, engagement, input);
          return row && !existingItem(record.id) ? [row] : [];
        });
        const pastRange = page.records.some(record => text(record.worked_on) > input.through);
        return { engagement, entries, ...(!pastRange && page.next_cursor ? { next_cursor: page.next_cursor } : {}) };
      })();
    },

    apply(input: InvoiceHoursApplyRequest): InvoiceHoursApplyResult {
      checkRange(input);
      if (typeof input.request_id !== 'string' || !requestId.test(input.request_id)
        || typeof input.engagement_revision !== 'string' || !revision.test(input.engagement_revision)
        || !Array.isArray(input.entries) || !input.entries.length || input.entries.length > RECORDS_MAX_PAGE_SIZE
        || input.entries.some(row => !row || !isId(row.id) || typeof row.revision !== 'string' || !revision.test(row.revision))
        || new Set(input.entries.map(row => row.id)).size !== input.entries.length) invalid('Choose distinct entries from the hours review.');
      const { engagement_id, from, through, engagement_revision } = input;
      const hash = digest([engagement_id, from, through, engagement_revision, input.entries.map(row => [row.id, row.revision])]);
      return commitLocalTransaction(db, () => {
        const prior = receipt.get(input.request_id) as { input_hash: string; result: string } | undefined;
        if (prior) {
          if (prior.input_hash !== hash) throw new RpcError('conflict', 'This request already prepared a different selection.', 409);
          return JSON.parse(prior.result) as InvoiceHoursApplyResult;
        }
        const { create, claim, stamp } = packs();
        const engagement = readEngagement(input, stamp);
        if (engagement.revision !== engagement_revision) return stale();
        const reviewed = input.entries.map(selected => {
          const snapshot = records.reviewSnapshot(BILLABLE_HOURS_OWNER, 'entry', selected.id);
          const row = snapshot && rowFrom(snapshot, engagement, input);
          if (!snapshot || !row || row.revision !== selected.revision || existingItem(row.id)) return stale();
          return { record: snapshot.record, row };
        });
        const total_cents = reviewed.reduce((total, { row }) => total + row.amount_cents, 0);
        if (!Number.isSafeInteger(total_cents)) return invalid('Choose fewer entries for one review.');
        const created_at = new Date((deps.now ?? Date.now)()).toISOString();
        const items = reviewed.map(({ record, row }) => {
          const summary = [row.task, row.description].filter(Boolean).join(' ').trim();
          const { record: item } = records.execute({ binding: create, principal: 'user_self', args: { values: {
            description: summary ? row.worked_on + ' — ' + summary : row.worked_on,
            source: 'hours', source_ref: row.id, status: 'pending', client_contact: engagement.client_contact ?? '',
            note: '', amount: row.amount_cents / 100, quantity: Math.round(row.minutes / 60 * 100) / 100,
            unit_price: engagement.rate_per_hour, occurred_on: row.worked_on, created_at,
          } } }) as { record: RecordsFriendlyRecord };
          records.execute({ binding: claim, principal: 'user_self', args: {
            id: row.id, expected_version: record._record.version, expected_revision: record._record.revision,
            set: { invoiced: true, invoice_ref: 'item:' + item.id },
          } });
          return { entry_id: row.id, item_id: item.id };
        });
        const result: InvoiceHoursApplyResult = { items, currency: engagement.currency, total_cents };
        saveReceipt.run(input.request_id, hash, JSON.stringify(result));
        return result;
      });
    },
  };
};

export type InvoiceHoursReviewService = ReturnType<typeof createInvoiceHoursReview>;
