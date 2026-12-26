/** D-419 §5.10. Two owner-only projections of installed Records packs. This never executes a
 * recipe, asks a model, sends a reminder or starts a goal. The normal goal start reads the
 * number afresh. Today uses the same checklist and send history as the reminder itself. */
import {
  DOCUMENT_INTAKE_ITEM, DOCUMENT_INTAKE_OWNER, RECORDS_MAX_PAGE_SIZE, amountText, asCurrencyCode,
  assetDateAt, isAssetDate, shiftAssetDate,
  type GoalAction, type GoalIdea, type GoalOpportunities, type RecordsFriendlyRecord, type RecordsPackRef,
} from '@recued/contracts';
import type { RecordsStore } from '../records/store.js';
import type { ComposeGoalsInput } from '../serve/compose-goals.js';
import { proveGoalNumber } from './goal-number.js';

export type ReadGoalOpportunities = (view: 'today' | 'automation') => Promise<GoalOpportunities>;
type Inputs = Pick<ComposeGoalsInput, 'records' | 'executeDeps' | 'number' | 'unlocked' | 'timeZone' | 'now' | 'store' | 'log'>;
const QUOTES = { publisher: 'recued-core', pack_slug: 'quote-pipeline' };
const DOCUMENTS = 'documents-to-confirm';
const WINS = 'quotes-won-in-period';
const days = (day: string, amount: number) => shiftAssetDate(day, { amount, unit: 'days' });
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

/** Bound the work like a recipe's pages: never turn a short traversal into a total. */
const rows = (store: RecordsStore, owner: RecordsPackRef, entity: string, filters: Record<string, unknown>, sort: string) => {
  const found = new Map<string, RecordsFriendlyRecord>();
  let cursor: string | undefined;
  do {
    const page = store.ownerSearch({ owner, entity, filters, sort, limit: RECORDS_MAX_PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    for (const row of page.records) {
      if (found.has(row.id) || found.size >= 1_000) throw new Error('The list is incomplete.');
      found.set(row.id, row);
    }
    cursor = page.next_cursor;
    if (cursor !== undefined && (!cursor || !page.records.length)) throw new Error('The list did not advance.');
  } while (cursor);
  return [...found.values()];
};

const worth = (open: RecordsFriendlyRecord[]): string => {
  const totals = new Map<string, number>();
  for (const row of open) {
    const currency = asCurrencyCode(row.currency);
    const value = Number(row.amount);
    if (!currency || row.amount == null || !Number.isFinite(value)) return '';
    totals.set(currency, (totals.get(currency) ?? 0) + value);
  }
  return ' worth ' + [...totals].map(([code, value]) => amountText(value, code)).join(' + ');
};

const reference = (records: RecordsStore, owner: RecordsPackRef, row: RecordsFriendlyRecord) => {
  const ref = records.reviewSnapshot(owner, row._record.entity, row.id);
  if (!ref) throw new Error('The record is no longer available.');
  return { id: row.id, incarnation: ref.incarnation };
};

export const readDocumentWork = (records: RecordsStore, executeDeps: Inputs['executeDeps'], view: 'today' | 'automation') => {
  const owner = DOCUMENT_INTAKE_OWNER;
  const actions: GoalAction[] = [];
  const discover = view === 'automation';
  const requests = rows(records, owner, 'request', { status: 'open' }, 'opened_at');
  const pending = new Map<string, RecordsFriendlyRecord[]>();
  // In the order they were entered, as the email lists them: it names the first 20.
  for (const item of rows(records, owner, DOCUMENT_INTAKE_ITEM, { status: { op: 'ne', value: 'received' } }, '_record.created_at')) {
    const ref = text(item.request_ref);
    const list = pending.get(ref) ?? [];
    list.push(item);
    pending.set(ref, list);
  }
  const clients = new Set<string>();
  let count = 0;
  for (const request of requests) {
    const items = pending.get('request/' + request.id);
    if (!items?.length) continue;
    const client = text(request.client_name);
    clients.add(text(request.client_email).toLowerCase() || client || request.id);
    count += items.length;
    if (discover) continue;
    const missing = items.filter(item => item.status === 'missing');
    const reminders = executeDeps.getDocumentReminders?.();
    let handed: string[] = [];
    if (missing.length && reminders && missing.length <= 100) {
      const check = reminders.forToday({ request: request.id, documents: missing.map(item => item.id) });
      handed = check.handed_in;
      if (check.due && executeDeps.recipeStore.getStored('chase-missing-documents')?.publisher_id === 'recued-core') {
        const documents = missing.filter(item => !handed.includes(item.id)).map(item => text(item.label));
        const n = documents.length;
        actions.push({ kind: 'remind', ...reference(records, owner, request), label: client,
          detail: [text(request.matter), n + (n === 1 ? ' missing document' : ' missing documents')].filter(Boolean).join(' · '),
          recipient: text(request.client_email), documents });
      }
    }
    for (const item of items) {
      if (item.status === 'proposed' || handed.includes(item.id)) {
        actions.push({ kind: 'review', ...reference(records, owner, item), label: client,
          detail: [text(request.matter), text(item.label)].filter(Boolean).join(' · ') });
      }
    }
  }
  return { actions, count, clients: clients.size };
};

export const readGoalOpportunities = async (input: Inputs, view: 'today' | 'automation'): Promise<GoalOpportunities> => {
  const ideas: GoalIdea[] = [];
  const actions: GoalAction[] = [];
  const { records, executeDeps } = input;
  if (!records || !input.unlocked()) return { ideas, actions };
  const discover = view === 'automation';
  const today = assetDateAt((input.now ?? Date.now)(), input.timeZone());
  const through = days(today, 2);
  const installed = (id: string) => executeDeps.recipeStore.getStored(id)?.publisher_id === 'recued-core';
  const available = async (owner: RecordsPackRef, id: string, measure: string) => {
    if (records.getNamespaceState(owner)?.state !== 'ready' || !installed(id)) return false;
    if (!discover) return true;
    const proof = await proveGoalNumber(input.number, id);
    if (!input.unlocked() || !('proof' in proof) || !proof.proof.measures.some(one => one.label === measure)) return false;
    return !input.store.states().some(({ goal_id, state }) => {
      const number = state === 'ended' ? undefined : input.store.get(goal_id)?.number;
      return number?.kind === 'recipe' && number.recipe_id === id && number.measure === measure;
    });
  };
  try {
    const owner = DOCUMENT_INTAKE_OWNER;
    if (await available(owner, DOCUMENTS, 'Documents to confirm') && input.unlocked()) {
      const work = readDocumentWork(records, executeDeps, view);
      const { count, clients } = work;
      actions.push(...work.actions);
      if (discover && count) ideas.push({
        kind: 'documents', reason: count + (count === 1 ? ' document' : ' documents') + ' to confirm for ' + clients + (clients === 1 ? ' client.' : ' clients.'),
        words: 'Confirm every document on open client requests',
        number: { kind: 'recipe', recipe_id: DOCUMENTS, measure: 'Documents to confirm', config: {} },
        target: { way: 'down', value: 0 }, target_on: days(today, 7),
      });
    }
  } catch { input.log?.('Could not read the client checklists for the owner.'); }

  try {
    if (await available(QUOTES, WINS, 'Quotes won') && input.unlocked()) {
      const open = rows(records, QUOTES, 'quote', { status: 'open', valid_until: { op: 'gte', value: today } }, 'valid_until')
        .filter(row => isAssetDate(row.valid_until) && text(row.sent_on) <= today);
      if (discover && open.length) {
        const first = today.slice(0, 8) + '01';
        const end = shiftAssetDate(shiftAssetDate(first, { amount: 1, unit: 'months' }), { amount: 1, unit: 'days' }, -1);
        const wins = rows(records, QUOTES, 'quote', { status: 'won' }, '-decided_on');
        if (wins.every(row => isAssetDate(row.decided_on))) {
          const won = wins.filter(row => text(row.decided_on) >= first && text(row.decided_on) <= today).length;
          ideas.push({
            kind: 'quotes', reason: open.length + (open.length === 1 ? ' open quote' : ' open quotes') + worth(open) + '. ' + won + ' won this month.',
            words: 'Win more quotes this month',
            number: { kind: 'recipe', recipe_id: WINS, measure: 'Quotes won', config: { from_day: first } },
            target: { way: 'up', value: won + 1 }, target_on: end,
          });
        }
      } else if (!discover) {
        for (const quote of open) {
          if (text(quote.valid_until) > through) break;
          actions.push({ kind: 'quote', ...reference(records, QUOTES, quote), label: text(quote.customer),
            detail: text(quote.label) + ' · Expires ' + text(quote.valid_until) });
        }
      }
    }
  } catch { input.log?.('Could not read the quotes for the owner.'); }
  return input.unlocked() ? { ideas, actions } : { ideas: [], actions: [] };
};
