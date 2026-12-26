import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  asCurrencyCode, currencyDecimals, isAssetDate, RpcError, type ClaimPurchase, type ClaimReceipt, type ExpenseClaim,
  type ExpenseClaimChange, type ExpenseClaimCreate, type ExpenseClaimsOverview, type RecordsFriendlyRecord,
} from '@recued/contracts';
import { reconcileRows } from '@recued/transforms';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';
import type { RecordsStore } from './store.js';

const owner = { publisher: 'recued-core', pack_slug: 'expense-ledger' };
const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const stale = (): never => { throw new RpcError('resource_changed', 'The claim or its purchases changed. Refresh and review them again.', 409); };
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const idOf = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value) ? value : invalid('Invalid claim or request ID.');
const month = (period: string) => typeof period === 'string' && /^\d{4}-\d{2}$/.test(period) && isAssetDate(period + '-01')
  ? period : invalid('Choose an expense month.');
const label = (value: unknown, optional = false) => {
  const v = text(value);
  return ((!v && !optional) || v.length > 160 || v.includes('\0')) ? invalid('Use a name or reference of up to 160 characters.') : v;
};
// Convert decimal text directly to minor units, including yen and three-decimal currencies.
const minor = (value: string, currency: string) => {
  const places = currencyDecimals(currency);
  const [whole, fraction = ''] = value.split('.');
  if (!/^\d{1,14}(\.\d+)?$/.test(value) || fraction.length > places) return 0;
  const amount = Number(whole + fraction.padEnd(places, '0'));
  return Number.isSafeInteger(amount) ? amount : 0;
};

interface Candidate {
  line: ClaimPurchase;
  locks: string[];
  file?: string;
}
interface SavedClaim {
  claim: ExpenseClaim;
  created: string;
  last?: string;
}

/** Freeze the reviewed amounts and receipt identities. Do not write paid
 * amounts into expense rows: doing so would change the reviewed evidence.
 * Like the Records rows, the claims belong to the namespace through updates
 * and uninstall, and leave with its permanent purge. */
export function createExpenseClaims(deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'getNamespace' | 'ownerSearch' | 'reviewSnapshot'>;
  codec: PreapprovalCodec;
  receipt?: (id: string, maxBytes: number) => Promise<ClaimReceipt>;
}) {
  const { db, records, codec } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS core_expense_claims (
      id TEXT PRIMARY KEY, publisher TEXT NOT NULL, pack_slug TEXT NOT NULL, period TEXT NOT NULL,
      open INTEGER NOT NULL, payload TEXT NOT NULL,
      FOREIGN KEY (publisher, pack_slug) REFERENCES core_record_namespaces(publisher, pack_slug) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS core_expense_claim_items (
      member TEXT PRIMARY KEY, claim_id TEXT NOT NULL REFERENCES core_expense_claims(id) ON DELETE CASCADE
    ) WITHOUT ROWID;`);
  const find = db.prepare<[string], { payload: string }>('SELECT payload FROM core_expense_claims WHERE id=?');
  const held = db.prepare<[string], { claim_id: string }>('SELECT claim_id FROM core_expense_claim_items WHERE member=?');
  const hold = db.prepare('INSERT INTO core_expense_claim_items VALUES (?,?)');
  const lookup = (id: string) => {
    const row = find.get(idOf(id));
    return row && codec.openSync!(row.payload) as SavedClaim;
  };
  const scope = () => {
    codec.assertUnlocked();
    const ns = records.getNamespace(owner);
    if (ns?.state.state !== 'ready' || !ns.schema.entities.expense) {
      throw new RpcError('not_configured', 'Install or restore Expense Ledger first.', 503);
    }
    return ns.activation_generation;
  };
  // A failed purchase review blocks new claims and submissions for this
  // month. Existing claims can still be read, paid or voided.
  const incomplete = (purchase_issue: string) => ({ available: [] as Candidate[], needs_review: 0, reserved: 0, purchase_issue });
  const purchases = (period: string, ownClaim?: string) => {
    const generation = scope();
    const rows: RecordsFriendlyRecord[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = records.ownerSearch({ owner, entity: 'expense', filters: { period: month(period) },
        sort: '_record.updated_at', limit: 200, ...(cursor ? { cursor } : {}) });
      rows.push(...page.records);
      cursor = page.next_cursor;
      if (rows.length > 1000 || (cursor && (seen.has(cursor) || !page.records.length)))
        return incomplete('Cannot check the whole month. Retry or choose a month with up to 1,000 entries.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    const result = reconcileRows({
      array: rows.filter(r => !text(r.source_ref)), with: rows.filter(r => !!text(r.source_ref)),
      keys: ['period', 'purchase_date', 'currency', 'merchant'], value_field: 'total',
      decisions_field: 'receipt_decisions', fill: ['filename', 'tax', 'category'],
    });
    if (!result) return incomplete('Too many possible matches. Check the purchases in Expense Ledger.');
    if (result.conflict) return incomplete('Resolve conflicting matches in Match receipts first.');
    const pending = new Set(result.pending.flatMap(p => [p.left.id, p.right.id]));
    const pairs = new Map(result.decided.filter(p => p.count_once).map(p => [p.left.id, p.right]));
    const available: Candidate[] = [];
    let reserved = 0, needs_review = 0;
    for (const primary of result.rows) {
      const receipt = pairs.get(primary.id);
      const members = receipt ? [primary, receipt] : [primary];
      const file = text((receipt ?? primary).source_ref);
      const locks = members.map(r => digest(['expense', r.id]));
      if (file) locks.push(digest(['receipt', file]));
      if (locks.some(key => { const existing = held.get(key); return existing && existing.claim_id !== ownClaim; })) {
        reserved++;
        continue;
      }
      const currency = asCurrencyCode(primary.currency);
      const amount_minor = currency && typeof primary.total === 'number' ? minor(String(primary.total), currency) : 0;
      if (!currency || !amount_minor || members.some(r => r.status !== 'reviewed' || r.duplicate_suspect === true || pending.has(r.id))) {
        needs_review++;
        continue;
      }
      const revisions = members.map(r => {
        const snap = records.reviewSnapshot(owner, 'expense', r.id);
        if (!snap) return stale();
        return [r.id, snap.incarnation, snap.record._record.revision];
      });
      const token = digest([generation, revisions, locks]);
      const filename = text((receipt ?? primary).filename);
      available.push({ locks, ...(file ? { file } : {}), line: {
        token, amount_minor, currency, merchant: text(primary.merchant), date: text(primary.purchase_date),
        category: text(primary.category), ...(file && filename ? { filename } : {}),
      } });
    }
    return { available, needs_review, reserved };
  };
  const overview = (period: string): ExpenseClaimsOverview => db.transaction(() => {
    const { available, ...review } = purchases(period);
    const summaries = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM core_expense_claims WHERE period=? OR open=1 ORDER BY open DESC, rowid DESC').iterate(period);
    const claims = [];
    for (const row of summaries) {
      const { lines, repayments, ...summary } = (codec.openSync!(row.payload) as SavedClaim).claim;
      claims.push(summary);
    }
    return { period, available: available.map(c => c.line), ...review, claims };
  })();
  const read = (id: string) => {
    scope();
    return lookup(id)?.claim ?? stale();
  };
  const selection = (period: string, tokens: string[], claimId?: string) => {
    const review = purchases(period, claimId);
    if ('purchase_issue' in review) return invalid(review.purchase_issue);
    const candidates = new Map(review.available.map(c => [c.line.token, c]));
    const chosen = tokens.map(token => candidates.get(token) ?? stale());
    const keys = chosen.flatMap(c => c.locks);
    if (new Set(keys).size !== keys.length) return invalid('A purchase or receipt appears twice.');
    if (new Set(chosen.map(c => c.line.currency)).size !== 1) return invalid('Use a separate claim for each currency.');
    return chosen;
  };
  const create = async (input: ExpenseClaimCreate): Promise<ExpenseClaim> => {
    scope();
    const id = idOf(input?.request_id);
    if (!Array.isArray(input.tokens) || input.tokens.length < 1 || input.tokens.length > 100
      || typeof input.include_receipts !== 'boolean') return invalid('Choose 1 to 100 purchases.');
    const payer = label(input.payer), purpose = label(input.purpose), period = month(input.period);
    const created = digest([payer, purpose, period, input.tokens, input.include_receipts]);
    const replay = () => {
      const saved = lookup(id);
      if (saved && saved.created !== created) return stale();
      return saved?.claim;
    };
    const previous = replay();
    if (previous) return previous;
    const chosen = db.transaction(() => selection(period, input.tokens))();
    const lines: ExpenseClaim['lines'] = [];
    let remaining = 32 * 1024 * 1024;
    for (const { line, file } of chosen) {
      if (!input.include_receipts || !file) { lines.push(line); continue; }
      if (!deps.receipt || !line.filename || !/^file:(?:local:|[0-9a-f]{32}$)/i.test(file))
        return invalid('Check the original receipts or save without files.');
      let receipt: ClaimReceipt;
      try { receipt = await deps.receipt(file, remaining); }
      catch { return invalid('Cannot read the receipts. Check access and the 32 MiB packet limit or save without files.'); }
      if (receipt.record_id !== file || receipt.filename !== line.filename || !/^(?:application\/pdf|image\/(?:jpeg|png|webp|heic))$/.test(receipt.mime_type)
        || receipt.size_bytes <= 0 || receipt.size_bytes > remaining || !/^[a-f0-9]{64}$/.test(receipt.blob_hash))
        return invalid('Check the receipt names, types and sizes or save without files.');
      remaining -= receipt.size_bytes;
      lines.push({ ...line, receipt });
    }
    const total_minor = lines.reduce((sum, item) => sum + item.amount_minor, 0);
    if (!Number.isSafeInteger(total_minor)) return invalid('This claim is too large. Split the purchases.');
    return db.transaction(() => {
      scope();
      const saved = replay();
      if (saved) return saved;
      // The read of a receipt can yield to another claim, an edit, or a pack update.
      const current = selection(period, input.tokens);
      const claim: ExpenseClaim = { id, payer, purpose, period, revision: 1, currency: lines[0]!.currency, status: 'draft',
        total_minor, paid_minor: 0, count: lines.length, lines, repayments: [] };
      db.prepare('INSERT INTO core_expense_claims VALUES (?,?,?,?,1,?)')
        .run(id, owner.publisher, owner.pack_slug, period, codec.sealSync({ claim, created }));
      for (const item of current) for (const key of item.locks) hold.run(key, id);
      return claim;
    }).immediate();
  };
  const change = (input: ExpenseClaimChange): ExpenseClaim => db.transaction(() => {
    scope();
    idOf(input?.request_id);
    const saved = lookup(input.id) ?? stale();
    const claim = saved.claim;
    const last = digest(input);
    if (last === saved.last) return claim;
    if (input.revision !== claim.revision || claim.status === 'void') return stale();
    switch (input.action) {
      case 'submit':
        if (claim.status !== 'draft' || !isAssetDate(input.submitted_on)) return invalid('Enter a valid submission date for this draft.');
        selection(claim.period, claim.lines.map(l => l.token), claim.id);
        claim.submitted_on = input.submitted_on;
        claim.status = 'submitted';
        break;
      case 'repay': {
        const amount = minor(text(input.amount), claim.currency);
        if (claim.status !== 'submitted' || !isAssetDate(input.paid_on) || input.paid_on < claim.submitted_on!
          || !amount || amount > claim.total_minor - claim.paid_minor)
          return invalid('Enter a positive payment up to the balance, dated on or after submission.');
        const reference = label(input.reference, true);
        if (reference && claim.repayments.some(row => row.reference === reference)) return invalid('That payment reference was already used.');
        claim.repayments.push({ amount_minor: amount, paid_on: input.paid_on, reference });
        claim.paid_minor += amount;
        if (claim.total_minor === claim.paid_minor) claim.status = 'paid';
        break;
      }
      case 'undo_repayment': {
        const previous = claim.repayments.pop();
        if (!previous) return invalid('No payment to undo.');
        claim.paid_minor -= previous.amount_minor;
        claim.status = 'submitted';
        break;
      }
      case 'void':
        if (claim.paid_minor) return invalid('This claim has repayments. Check them before voiding it.');
        db.prepare('DELETE FROM core_expense_claim_items WHERE claim_id=?').run(claim.id);
        claim.status = 'void';
        break;
      default: return invalid('Choose a claim action.');
    }
    claim.revision++;
    db.prepare('UPDATE core_expense_claims SET open=?, payload=? WHERE id=?')
      .run(Number(claim.status === 'submitted'), codec.sealSync({ ...saved, last }), claim.id);
    return claim;
  }).immediate();
  return { overview, read, create, change };
}

export type ExpenseClaims = ReturnType<typeof createExpenseClaims>;
