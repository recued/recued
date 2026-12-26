import { invoiceWords } from './chat-report-text.js';
import type { ChatReviewLanguage } from './chat-review-language.js';
import {
  RpcError, aiAutomationInvoiceOwes, isAssetDate, isRecordsExecutionBinding,
  recordsPrincipalFromExecutionSource, type ExecutionSource, type ScanFn,
  type AiAutomationInvoiceFacts, type IngredientManifest, type RecordsFriendlyRecord,
} from '@recued/contracts';
import { INVOICE_BOOK_OWNER as owner, type RecordsStore } from '../records/store.js';
import type { OpAdmissionGate } from '../op-admission-gate.js';
import { recordsOperationReachable } from '../records/reachability.js';
import { invoiceBookFactsOf } from './invoice-reminders.js';

export interface VerifiedInvoice {
  id: string;
  facts: AiAutomationInvoiceFacts;
  identity: string;
  revision: number;
}
export interface VerifiedBook {
  identity(): string | undefined;
  open(): VerifiedInvoice[];
  byRef(ref: string): VerifiedInvoice;
  get(id: string): VerifiedInvoice | undefined;
}
const fail = (message: string): never => { throw new RpcError('resource_changed',message,409); };
const incomplete = (): never =>
  fail('I can’t verify all of Invoice Book. Choose specific invoice numbers or check the book.');
export const overdue = ({facts:f}:VerifiedInvoice, day:string) =>
  f.status === 'open' && aiAutomationInvoiceOwes(f) && !!f.due_on && f.due_on < day;
export const invoiceSummary = ({facts:f}:VerifiedInvoice, includeClient = false, lang:ChatReviewLanguage='en') => {
  const words=invoiceWords[lang];
  const name = includeClient && !f.client_name.includes('@') ? f.client_name.replace(/\s+/gu,' ').trim() : '';
  return [f.ref,...(includeClient ? [name || words.noName] : []),f.status==='open'?words.open:f.status,
    f.currency + ' ' + f.outstanding,f.due_on ? words.due + f.due_on : words.noDate].join(' · ');
};

/** The local owner Records store is synchronous. Callers hold one read snapshot
 * through paging, identity checks and the approval transaction. */
export const verifiedInvoiceBook = (
  records: Pick<RecordsStore,'getNamespace'|'ownerSearch'|'ownerInspect'>,
  manifest: () => IngredientManifest | null | undefined,
  access: {
    userId: string;
    enabled(): boolean;
    gate: Pick<OpAdmissionGate, 'isOpGranted'> | undefined;
    scan: ScanFn | undefined;
  },
): VerifiedBook => {
  const source: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'automation-invoices', user_id: access.userId };
  const principal = recordsPrincipalFromExecutionSource(source);
  const identity = () => {
    if (!access.enabled() || !access.gate) return;
    const book = manifest();
    const ns = records.getNamespace(owner);
    const state = ns?.state;
    if (!book || !ns || state?.state !== 'ready' || state.version !== 10) return;
    // Direct owner reads bypass dispatch. Recheck the installed Records groups and
    // the owner's qualified pack operations each time, including after approval.
    for (const action of ['get', 'search']) {
      const key = 'invoice.' + action;
      const binding = book.surfaces?.records?.executes[key];
      const id = book.operations?.[key]?.operation_id;
      if (!isRecordsExecutionBinding(binding) || binding.owner.publisher !== owner.publisher
        || binding.owner.pack_slug !== owner.pack_slug || binding.entity !== 'invoice' || binding.action !== action
        || id !== owner.publisher + '.' + owner.pack_slug + '.' + key
        || !recordsOperationReachable({ records, manifest: () => book, scan: access.scan }, principal, book.slug, key, binding)
        || !access.gate.isOpGranted(source, id)) return;
    }
    return JSON.stringify([ns.activation_generation,state.version,state.declaration_hash,state.storage_schema_hash]);
  };
  const check = () => identity() ?? fail('Connect Invoice Book and allow reading invoices first.');
  const read = (id:string, expected?:RecordsFriendlyRecord) => {
    const { record,verified_incarnation } = records.ownerInspect(owner,'invoice',id);
    if (!record && !expected) return;
    if (!record || !verified_incarnation || record.id !== id || record._record.entity !== 'invoice'
      || (expected && record._record.revision !== expected._record.revision)) return incomplete();
    const f = invoiceBookFactsOf(record);
    if (!f || !/^[A-Z]{3}$/.test(f.currency) || !f.invoice_key.endsWith(':' + id)
      || (record.due_on != null && !isAssetDate(record.due_on)) || f.status === 'other'
      || (f.status === 'settled' && !/^0+(?:\.0+)?$/.test(f.outstanding))) return incomplete();
    return { id, facts:f, identity:verified_incarnation, revision:record._record.revision };
  };
  return {
    identity,
    get(id) { check(); return read(id); },
    byRef(ref) {
      check();
      const page = records.ownerSearch({ owner,entity:'invoice',filters:{ref},limit:2 });
      if (page.records.length !== 1 || page.next_cursor !== undefined || page.records[0]?.ref !== ref)
        return fail('Choose one exact number per invoice. Check ' + ref + '.');
      return read(page.records[0].id,page.records[0]) ?? incomplete();
    },
    open() {
      check();
      const seen = new Set<string>(), cursors = new Set<string>(), rows:VerifiedInvoice[] = [];
      let cursor:string|undefined;
      do {
        if (cursors.size >= 50) return incomplete();
        const page = records.ownerSearch({ owner,entity:'invoice',filters:{status:'open'},limit:200,
          ...(cursor !== undefined && {cursor}) });
        for (const record of page.records) {
          if (seen.has(record.id) || record.status !== 'open' || seen.size >= 10_000) return incomplete();
          seen.add(record.id);
          rows.push(read(record.id,record) ?? incomplete());
        }
        cursor = page.next_cursor;
        if (cursor !== undefined) {
          if (!cursor || cursors.has(cursor)) return incomplete();
          cursors.add(cursor);
        }
      } while (cursor !== undefined);
      return rows;
    },
  };
};
