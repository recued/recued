import { invoiceHeading } from './chat-report-text.js';
import { chatReviewLanguage, reviewWords, type ChatReviewLanguage } from './chat-review-language.js';
import {
  RpcError, isAssetDate, newGettingPaidCaseLife, type AutomationMonitor, type InvoiceSelection, type AutomationTiming,
} from '@recued/contracts';
import { fields, nextCheck, readTiming, reference } from './resolve-request.js';
import { localDay, shiftDay } from './check-capability.js';
import type { InvoiceClaims } from './invoice-claims.js';
import { overdue, invoiceSummary, type VerifiedBook, type VerifiedInvoice } from './verified-invoices.js';

const fail = (message:string):never => { throw new RpcError('resource_changed',message,409); };
export const readInvoiceSelection = (raw:unknown):InvoiceSelection => {
  const names = ['kind','action'];
  const { action } = fields(raw,[...names,'timing','refs','ref','alert_after_days','future','desk','from','through']);
  const kind = 'invoices';
  if (action==='remind_once') {
    const {ref,desk,from}=fields(raw,[...names,'ref','desk','from']);
    return {kind,action,ref:reference(ref),desk:reference(desk),from:reference(from)};
  }
  if (action === 'report') return { kind,action,timing:readTiming(fields(raw,[...names,'timing']).timing) };
  const { refs, timing, desk, from, through, future, alert_after_days } = fields(raw,[...names,'refs',
    ...(action === 'watch' ? ['timing','alert_after_days'] : ['desk','from','through','future'])]);
  if (!Array.isArray(refs) || refs.length > 100 || new Set(refs).size !== refs.length)
    return fail('Choose up to 100 different invoices.');
  const numbers = refs.map(reference);
  if (action === 'watch' && refs.length) {
    const check = readTiming(timing);
    if (alert_after_days === undefined) return {kind,action,timing:check,refs:numbers};
    if (check.kind !== 'daily' || typeof alert_after_days !== 'number' || !Number.isInteger(alert_after_days)
      || alert_after_days < 1 || alert_after_days > 365)
      return fail('Choose a daily check and a whole number of days from 1 to 365.');
    return {kind,action,timing:check,refs:numbers,alert_after_days};
  }
  if (action !== 'reminders' || typeof future !== 'boolean' || (!refs.length && !future) || !isAssetDate(through))
    return fail('Choose invoices, a sender and a last day.');
  return {kind,action,refs:numbers,desk:reference(desk),from:reference(from),future,through};
};

type Member = { id:string; identity:string; ref:string; key:string; stamp?:string; finished?:string };
type Baseline = Pick<VerifiedInvoice,'id'|'identity'|'revision'> & { due:string };
export interface InvoiceSnapshot {
  mail?:ReturnType<InvoiceClaims['one']>;
  source:string;
  rows:Member[];
  previous?:Baseline[];
  lastDay?:string;
  alertOn?:string;
  sender?:string;
}
const member = (r:VerifiedInvoice):Member => ({id:r.id,identity:r.identity,ref:r.facts.ref,key:r.facts.invoice_key});
const due = (rows:VerifiedInvoice[],day:string) => rows.filter(r=>overdue(r,day));
const baseline = (rows:VerifiedInvoice[],day:string):Baseline[] => rows.flatMap(r =>
  r.facts.due_on && r.facts.due_on >= day ? [{id:r.id,identity:r.identity,revision:r.revision,due:r.facts.due_on}] : []);
const schedule = (t:AutomationTiming) => (t.kind === 'once' ? 'Once on ' + t.date : t.kind === 'daily' ? 'Daily' :
  'Every ' + ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][t.weekday-1]) +
  ' at ' + t.time + (t.kind !== 'once' && t.through ? ' through ' + t.through : '');
// Whole-book reports cannot answer a targeted lookup. Match known records
// locally and only to withhold a report. Never use a name to choose a client.
const normaliseLabel = (text:string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
function namesRecord(words:string, rows:VerifiedInvoice[]):boolean {
  const text = normaliseLabel(words);
  // A closed or mistyped identifier may be absent from open(). Do not
  // broaden such a lookup to all overdue records. Learn reference prefixes
  // from the book itself, without assuming an English invoice abbreviation.
  if (/[^\s@]+@[^\s@]+/u.test(text)) return true;
  const prefixes = new Set(Array.from(text.matchAll(/(?:^|[^\p{L}\p{N}])(\p{L}{2,})[\s#_./-]*\p{N}+/gu), m => m[1]));
  if (prefixes.size && rows.some(({facts}) => {
    const prefix = /^(\p{L}{2,})[\s#_./-]*\p{N}+/u.exec(normaliseLabel(facts.ref));
    return prefix && prefixes.has(prefix[1]);
  })) return true;
  const breaks = new Set(Array.from(new Intl.Segmenter('und',{granularity:'word'}).segment(text), part => part.index));
  // Word segmentation may keep possessives and mail addresses in a single segment.
  for (const match of text.matchAll(/['’@]/gu)) breaks.add(match.index);
  breaks.add(text.length);
  const mentioned = (value?:string) => {
    const label = normaliseLabel(value ?? '');
    if (!label) return false;
    for (let at = text.indexOf(label); at >= 0; at = text.indexOf(label,at+1)) {
      if (breaks.has(at) && breaks.has(at+label.length)) return true;
    }
    return false;
  };
  return rows.some(({facts}) => mentioned(facts.ref) || mentioned(facts.client_name) || mentioned(facts.client_email));
}

const report = (rows:VerifiedInvoice[],includeClients=false,lang:ChatReviewLanguage='en') => [
  ...rows.slice(0,100).map(row=>invoiceSummary(row,includeClients,lang)),
  ...(rows.length>100 ? [reviewWords(lang)('Showing the first 100. Open Invoice Book for the rest.',
    'Se muestran las primeras 100. Abre Invoice Book para ver el resto.',
    '最初の100件です。残りは Invoice Book で確認してください。','只顯示前 100 張。請開啟 Invoice Book 查看其餘發票。')] : []),
];
const next = (t:AutomationTiming,at:number,zone:string) => nextCheck(t,zone,at) ?? fail('Choose a future check time.');
type Notify = (headline:string, items:string[], issue?:boolean) => void;

export const createInvoiceMonitor = (book:VerifiedBook, claims:InvoiceClaims) => {
  const identity = () => book.identity() ?? fail('Invoice Book needs access or a new review.');
  const overdueRows = (at:number,zone:string) => {
    identity();
    const rows=due(book.open(),localDay(at,zone));
    if (rows.length>100) return fail('More than 100 invoices are overdue. Review specific invoice numbers instead.');
    return rows;
  };
  const inspect = (s:InvoiceSelection,v:AutomationMonitor,at:number,show?:import('./chat-rehearsal.js').ShowSample,fromList=false) => {
    const zone = v.time_zone, day = localDay(at,zone);
    const snap:InvoiceSnapshot = {source:identity(),rows:[]};
    const rows = s.action === 'report' ? due(book.open(),day) :
      s.action==='remind_once' ? [book.byRef(s.ref)] : s.refs.map(book.byRef);
    if (new Set(rows.map(r=>r.id)).size !== rows.length) return fail('Choose each invoice once.');
    const proof:unknown[] = [snap.source,rows];
    v.steps = ['Invoice Book · As of ' + day + ' in ' + zone + '. Overdue means open, positive and due before today.'];
    if (s.action==='remind_once') {
      const row=rows[0]!, mail=claims.one(row,s,zone,day,v.id);
      // A whole-book selection must not revive a backlog past the last
      // reminder window. This check also runs at the final mail handoff.
      if (fromList && (!row.facts.due_on || !newGettingPaidCaseLife(row.facts.invoice_key,row.facts.due_on,at,zone)))
        return fail('No remaining dates before the cutoff.');
      snap.rows=[member(row)];
      snap.mail=mail;
      proof.push(mail);
      v.title='One payment reminder · '+row.facts.ref;
      v.one_reminder='review';
      v.steps.push(invoiceSummary(row,true),'From '+mail.address,'To '+mail.to,'Subject · '+mail.subject,mail.body);
      show?.({heading:v.title,items:v.steps.slice(1),detail:'Only this email. Nothing has been sent or scheduled.'});
      return {snapshot:snap,proof};
    }
    if (s.action !== 'reminders') {
      v.title = s.action === 'report' ? 'Overdue invoices' : 'Watch ' + rows.length + ' invoices';
      v.next_at = next(s.timing,at,zone);
      v.steps.push(schedule(s.timing) + '. Only in Today. No customer emails.',
        s.action === 'report' ? 'Read all overdue invoices each time. Currently ' + rows.length + '.'
          : 'Only these numbers. Stop following each when closed. Payment requires settlement in the book.',...report(rows));
      if (s.action === 'watch') {
        snap.rows = rows.map(member);
        if (s.alert_after_days !== undefined) {
          snap.alertOn = shiftDay(day,s.alert_after_days);
          if (s.timing.kind !== 'daily' || (s.timing.through && s.timing.through < snap.alertOn))
            return fail('Keep the daily check open through the alert date.');
          proof.push(snap.alertOn);
          v.steps.push('Flag unpaid invoices in Needs you once at the first check on or after '
            + snap.alertOn + '. Keep checking until closed or the last day.');
        }
      }
      show?.(s.action==='report' ? {
        heading:rows.length+' overdue · Invoice Book', items:rows.map(row=>invoiceSummary(row)),
        detail:'Open invoices with a balance due before '+day+'. The list refreshes at each check.',
      } : {
        heading:'Current balances · Invoice Book',items:rows.map(row=>invoiceSummary(row)),
        detail:'Only the selected invoices are checked for changes.'+
          (snap.alertOn?' Unpaid balances would be flagged on or after '+snap.alertOn+'.':''),
      });
      return {snapshot:snap,proof};
    }
    if (s.through < day) return fail('Choose today or a later last day.');
    const sender = claims.senders().find(b=>b.desk===s.desk && b.from===s.from);
    if (!sender) return fail('Choose a working mailbox with book-wide reminders off.');
    snap.sender = sender.label;
    v.title = 'Invoice reminders · ' + (s.future ? rows.length ? 'Selected and new' : 'New overdue only' : 'Selected only');
    v.approvals = true;
    v.next_at = at + 60_000;
    v.steps.push('From ' + sender.label + '. Ask you before every email. Never send automatically.',
      'Use the remaining slots at the due date, 7 and 14 days later. Skip missed dates. Customer jobs keep their invoices.',
      'Stop at midnight starting ' + shiftDay(s.through,1) + '. Return unresolved invoices to you. Pausing withdraws waiting requests.');
    if (s.future) {
      snap.previous = baseline(book.open(),day);
      snap.lastDay = day;
      v.steps.push((rows.length ? 'Also watch' : 'Watch only')+' for due dates that pass after activation. Check each minute. Require the same open invoice on both sides of midnight. Exclude late additions and changes across that boundary. Resume from a new baseline.');
    }
    const details:string[] = [];
    for (const r of rows) {
      const decision = claims.review(r,s,at,zone);
      const { stamp, reason, slots, to } = decision;
      proof.push(decision);
      const dates = slots?.map(t=>new Date(t).toLocaleString('en-US',{timeZone:zone,dateStyle:'short',timeStyle:'short'})).join(', ');
      details.push(invoiceSummary(r) + ' · ' + (stamp ? to + ' · ' + dates : 'Excluded · ' + reason));
      snap.rows.push({...member(r),...(stamp ? {stamp} : {finished:reason ?? 'Excluded'})});
    }
    const count = snap.rows.filter(r=>r.stamp).length;
    show?.({
      heading:count+' eligible for approval · '+(rows.length-count)+' excluded',
      items:details,
      detail:(s.future ? 'Only newly overdue invoices verified across the due date can join this list. ' : '')+
        'Each reminder would need your approval. No invoice was claimed and no email was prepared.',
    });
    if (!count && !s.future) delete v.next_at;
    v.steps.push(rows.length + ' selected · ' + count + ' eligible · ' + (rows.length-count) + ' excluded.',...details);
    return {snapshot:snap,proof};
  };
  const start = (s:InvoiceSelection,v:AutomationMonitor,snap:InvoiceSnapshot,at:number,first:boolean) => {
    if (identity() !== snap.source) return fail('Invoice Book changed. Start a new review.');
    if (s.action==='remind_once') return fail('One email cannot be scheduled.');
    if (s.action !== 'reminders') {
      v.next_at = next(s.timing,at,v.time_zone);
      return;
    }
    if (!v.next_at && first) return fail('No eligible reminders.');
    if (s.through < localDay(at,v.time_zone)) return fail('The review period ended.');
    if (first) for (const row of snap.rows) {
      if (!row.stamp) continue;
      const r = book.get(row.id);
      if (!r || r.identity !== row.identity) return fail('An invoice changed.');
      claims.claim(v.id,r,s,at,v.time_zone,row.stamp);
    }
    if (!first && s.future) {
      snap.lastDay = localDay(at,v.time_zone);
      snap.previous = baseline(book.open(),snap.lastDay);
    }
    claims.control(v.id,'active');
    v.next_at = at + 60_000;
  };
const advance = (s:InvoiceSelection,v:AutomationMonitor,snap:InvoiceSnapshot,at:number,notify:Notify) => {
    if (s.action==='remind_once') return fail('One email cannot be scheduled.');
    const zone = v.time_zone, day = localDay(at,zone);
    if (identity() !== snap.source) return fail('Invoice Book changed. Start a new review.');
    if (s.action === 'report') {
      const rows = due(book.open(),day);
      notify(rows.length + ' overdue · Invoice Book',report(rows));
      return nextCheck(s.timing,zone,at);
    }
    const expired = s.action === 'reminders' ? day > s.through :
      s.timing.kind !== 'once' && !!s.timing.through && day > s.timing.through;
    const alerts:string[] = [], changes:string[] = [];
    if (s.action === 'reminders' && s.future && !expired) {
      const current = book.open();
      const prior = new Map(snap.previous?.map(r=>[r.id,r]));
      const known = new Set(snap.rows.map(r=>r.id));
      for (const r of due(current,day)) {
        const old = prior.get(r.id);
        if (!old || known.has(r.id)) continue;
        if (old.identity !== r.identity || old.revision !== r.revision || old.due !== r.facts.due_on || old.due < snap.lastDay!) {
          alerts.push(r.facts.ref + ' · Terms changed across the due date. Check it yourself.');
          continue;
        }
        if (snap.rows.length >= 500) return fail('Review the next group of invoices. This check reached 500.');
        const {stamp,reason,to} = claims.review(r,s,at,zone);
        if (!stamp) {
          alerts.push(r.facts.ref + ' · ' + reason);
          continue;
        }
        claims.claim(v.id,r,s,at,zone,stamp);
        snap.rows.push({...member(r),stamp});
        changes.push(invoiceSummary(r) + ' · Review each reminder to ' + to);
      }
      snap.previous = baseline(current,day);
      snap.lastDay = day;
    }
    const next = s.action === 'reminders' ? at + 60_000 : nextCheck(s.timing,zone,at);
    const alert = s.action === 'watch' && !!snap.alertOn && day >= snap.alertOn;
    for (const row of snap.rows) {
      if (row.finished) continue;
      const r = book.get(row.id);
      if (!r || r.identity !== row.identity || r.facts.invoice_key !== row.key) {
        row.finished = 'The original invoice is unavailable.';
        alerts.push(row.ref + ' · ' + row.finished);
      } else if (r.facts.status !== 'open') {
        if (s.action === 'reminders') claims.close(v.id,row.key,r.facts.status,at);
        row.finished = r.facts.status;
        changes.push(invoiceSummary(r));
      } else if (expired || !next) {
        row.finished = 'Still open. Returned to you.';
        alerts.push(invoiceSummary(r) + ' · ' + row.finished);
      } else if (s.action === 'reminders') {
        const why = claims.outcome(v.id,row.key);
        if (why) {
          row.finished = why;
          alerts.push(row.ref + ' · ' + why);
        }
      } else if (alert) alerts.push(invoiceSummary(r) + ' · Still open. Daily checks continue.');
      else changes.push(invoiceSummary(r));
      if (row.finished && s.action === 'reminders') claims.control(v.id,'released',row.key);
    }
    if (alert) delete snap.alertOn;
    if (alerts.length) notify('Invoices to review',alerts,true);
    if (changes.length) notify('Invoice Book update',changes);
    if (expired || !next || (!(s.action === 'reminders' && s.future) && snap.rows.every(r=>r.finished))) {
      if (!changes.length && !alerts.length) notify('Invoice check ended',['No outstanding work in this selection.']);
      return null;
    }
    return next;
  };
  const current = (at:number,zone:string,includeClients=false,ownerWords?:string) => {
    const source = identity(), open = book.open();
    const lang=chatReviewLanguage(ownerWords);
    if (ownerWords && namesRecord(ownerWords,open)) {
      return {text:reviewWords(lang)('This report covers every overdue invoice. Which invoice number do you mean? You can check a specific balance in Invoice Book.',
        'Este informe incluye todas las facturas vencidas. ¿Qué número de factura quieres consultar? Puedes comprobar su saldo en Invoice Book.',
        'このレポートはすべての期限切れ請求書が対象です。請求書番号はどれですか？個別の残高は Invoice Book で確認できます。',
        '這份報告涵蓋所有逾期發票。你指的是哪個發票號碼？可在 Invoice Book 查看個別餘額。'),proof:undefined};
    }
    const rows = due(open,localDay(at,zone));
    return {proof:includeClients ? [source,'invoice_clients',rows] : [source,rows],text:[invoiceHeading(lang,rows.length,at,zone),
      ...report(rows,includeClients,lang)].join('\n')};
  };
  return { inspect,start,advance,claims,current,overdueRows, source:()=>book.identity(), available:()=>!!book.identity() };
};
export type InvoiceMonitor = ReturnType<typeof createInvoiceMonitor>;
