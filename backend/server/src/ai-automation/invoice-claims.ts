import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  aiAutomationInvoiceClientOf, aiAutomationInvoiceOf, aiAutomationListHas, aiAutomationReminderMailboxHold,
  aiAutomationPaymentReminderCall, aiAutomationSentLine, aiAutomationReplyWithAiLine, isMailboxAddress, RpcError,
  canonicalJSONStringify, GETTING_PAID_TIMING, newGettingPaidCaseLife, switchedOverAiAutomation,
  type DishAiAutomation, type InvoiceSelection, type MonitorStatus,
} from '@recued/contracts';
import type { InvoiceRemindersDeps } from './invoice-reminders.js';
import { withRunAbortContext } from '../execution/run-abort-context.js';
import { createContactMailAutomationStore } from '../storage/contact-mail-automation-store.js';
import { aiAutomationReplyReconciliationId } from './case-reply.js';
import { localDay } from './check-capability.js';
import { overdue, type VerifiedBook, type VerifiedInvoice } from './verified-invoices.js';

type Choice = Extract<InvoiceSelection,{action:'reminders'}>;
type Single = Extract<InvoiceSelection,{action:'remind_once'}>;
type Claim = {
  job:string; invoice_key:string; stamp:string; desk:string; mailbox:string; through_day:string;
  zone:string; case_id:string|null; mode:'active'|'paused'|'released';
};
type Sender = NonNullable<MonitorStatus['invoice_senders']>[number];
const hash = (data:unknown) => createHash('sha256').update(canonicalJSONStringify(data)).digest('hex');

/** Each reservation exists before the async case seal. The insert guard and
 * link run inside the case transaction. The regular sweep uses the same fence.
 * No claim ever changes a dish or arms a whole-book sweep. */
export const createInvoiceClaims = (db:Database.Database, book:VerifiedBook, senderIdentity:(slug:string)=>string|undefined,
  enabled:()=>boolean, canSendOnce:()=>boolean=()=>false) => {
  db.exec(`CREATE TABLE IF NOT EXISTS automation_invoice_claims(
    job TEXT NOT NULL, invoice_key TEXT NOT NULL, stamp TEXT NOT NULL, desk TEXT NOT NULL, mailbox TEXT NOT NULL,
    through_day TEXT NOT NULL, zone TEXT NOT NULL, case_id TEXT UNIQUE, mode TEXT NOT NULL, PRIMARY KEY(job,invoice_key));
    CREATE UNIQUE INDEX IF NOT EXISTS automation_one_claim ON automation_invoice_claims(invoice_key) WHERE mode!='released';
    CREATE TABLE IF NOT EXISTS automation_invoice_once (
      invoice_hash TEXT PRIMARY KEY, review TEXT NOT NULL UNIQUE, outcome TEXT NOT NULL
    );`);
  const policy=createContactMailAutomationStore(db);
  let host: InvoiceRemindersDeps | undefined;
  const forCase = (id:string) => db.prepare('SELECT * FROM automation_invoice_claims WHERE case_id=?').get(id) as Claim|undefined;
  const reserved = (key:string) => db.prepare('SELECT review FROM automation_invoice_once WHERE invoice_hash=?')
    .pluck().get(hash(key)) as string|undefined;
  const claimed = (key:string, ownReview?:string) => {
    const held=reserved(key);
    return (!!held && held!==ownReview) ||
      !!db.prepare("SELECT 1 FROM automation_invoice_claims WHERE invoice_key=? AND mode!='released'").get(key);
  };
  const now = () => host?.now?.() ?? Date.now();
  const sender = (desk:string, from:string) => {
    if (!host || !enabled()) return;
    const dish = host.dishById(desk);
    const settings = dish && switchedOverAiAutomation(dish);
    const address = host.mailboxList().find(b => b.slug === from)?.address;
    const identity = senderIdentity(from);
    if (!address || !identity || !dish || dish.enabled === false || !settings?.model_source_id || settings.paused
      || settings.draft_only || settings.reminds_invoices || host.paused?.(desk)
      || aiAutomationReminderMailboxHold(host.mailbox(from),host.reads(desk,from))) return;
    return { settings,address,stamp:hash([identity,address,dish.recipe_id,settings]) };
  };
  const senders = ():Sender[] => {
    if (!host || !enabled()) return [];
    const boxes = host.mailboxList();
    return host.dishes().flatMap(({dish_id:desk}) => boxes.flatMap(({slug:from}) => {
      const source = sender(desk,from);
      return source ? [{desk,from,label:source.address + ' · ' + desk}] : [];
    }));
  };
  const evaluate = (r:VerifiedInvoice, desk:string, from:string, zone:string, through:string) => {
    const d = host, s = sender(desk,from), f = r.facts, to = aiAutomationInvoiceClientOf(f);
    const source = book.identity();
    if (!d || !s || !source || d.ownerTimeZone?.() !== zone || through < localDay(now(),zone))
      return {reason:'Check the book, sender, dates or time zone.'};
    if (!overdue(r,localDay(now(),zone))) return {reason:'No overdue balance.'};
    if (!to || d.ownAddresses().has(to) || aiAutomationListHas(s.settings.blocked,to) || policy.read(to).paused)
      return {reason:'Missing, blocked or own email address.'};
    try {
      if (d.customerJobsFollowsUp(r.id)) return {reason:'Already followed up in Customer jobs.'};
    } catch { return {reason:'Couldn’t verify Customer jobs.'}; }
    return {to,stamp:hash([source,r.identity,r.facts,s.stamp,zone,through])};
  };
  // A one-time approval never opens a case, claims a future slot or
  // inherits permission to send automatically from the dish.
  const refuse=(message:string):never=>{ throw new RpcError('resource_changed',message,409); };
  const mayShowOnce=(c:Single,stamp:string)=>canSendOnce() && sender(c.desk,c.from)?.stamp===stamp;
  const one = (r:VerifiedInvoice,c:Single,zone:string,day:string,id:string) => {
    const f=r.facts, s=sender(c.desk,c.from);
    if (!canSendOnce() || !s || !isMailboxAddress(s.address) || claimed(f.invoice_key,id) || host?.store.gettingPaidCaseOf(f.invoice_key))
      return refuse('Check the sender or an existing payment reminder for this invoice.');
    const decision=evaluate(r,c.desk,c.from,zone,day);
    if (!decision.to || !isMailboxAddress(decision.to) || !decision.stamp)
      return refuse(decision.reason ?? 'Check the invoice again.');
    const line=aiAutomationSentLine(s.settings);
    const call=aiAutomationPaymentReminderCall({facts:f,reminder:1,from:c.from,
      ...(line!==undefined && {ai_line:line})});
    if (!call.ok || call.args.to!==decision.to || typeof call.args.subject!=='string' || typeof call.args.body!=='string'
      || /[\r\n]/u.test(call.args.subject)) return refuse('Check the invoice details.');
    return {key:f.invoice_key,stamp:decision.stamp,sender:s.stamp,policy:policy.read(decision.to).revision,
      from:c.from,address:s.address,to:decision.to,subject:call.args.subject,
      body:aiAutomationReplyWithAiLine(call.args.body,line)};
  };
  // The caller commits the fence and the consumed review in one transaction
  // before doing any I/O. A crash leaves an uncertain outcome, never a retry.
  const reserveOnce=(key:string,id:string)=>{
    if (claimed(key) || !db.prepare("INSERT OR IGNORE INTO automation_invoice_once VALUES (?,?,'unknown')").run(hash(key),id).changes)
      return refuse('Check the earlier payment reminder first.');
  };
  const finishOnce=(id:string,outcome:'sent'|'not_sent'|'unknown')=>{
    if (outcome==='not_sent') db.prepare("DELETE FROM automation_invoice_once WHERE review=? AND outcome='unknown'").run(id);
    else db.prepare("UPDATE automation_invoice_once SET outcome=? WHERE review=? AND outcome='unknown'").run(outcome,id);
  };
  const dispatchOnce=async (id:string,mail:ReturnType<typeof one>,check:()=>void):Promise<'sent'|'not_sent'|'unknown'>=>{
    const d=host, reconciliation_id=aiAutomationReplyReconciliationId(id,'invoice-once');
    if (!d) return 'not_sent';
    let checked=false, rejected=false;
    const guard=()=>{
      try {
        if (reserved(mail.key)!==id) return refuse('This reminder is no longer approved.');
        check();
        checked=true;
      } catch (e) { rejected=true; throw e; }
    };
    try {
      const sent=await withRunAbortContext({unattended_mail:true},()=>d.sendMail(mail.from,{
        to:[mail.to],subject:mail.subject,body_text:mail.body,reconciliation_id,before_dispatch:guard,
      }));
      return checked && !rejected && (sent?.already_sent || sent?.message_id?.trim()) ? 'sent' : 'unknown';
    } catch {
      if (rejected && !checked) return 'not_sent';
      try {
        const claim=d.sendClaimStatus?.(reconciliation_id);
        if (claim==='not_sent' || claim==='released') return 'not_sent';
      } catch { /* Missing evidence leaves the reservation intact. */ }
      return 'unknown';
    }
  };
  const review = (r:VerifiedInvoice, c:Choice, at:number, zone:string):{
    stamp?:string; slots?:number[]; to?:string; reason?:string;
  } => {
    const f = r.facts;
    if (claimed(f.invoice_key) || host?.store.gettingPaidCaseOf(f.invoice_key))
      return {reason:'An existing case or another review owns this invoice.'};
    const decision = evaluate(r,c.desk,c.from,zone,c.through);
    if (!decision.stamp || !f.due_on) return {reason:decision.reason ?? 'No due date.'};
    const life = newGettingPaidCaseLife(f.invoice_key,f.due_on,at,zone);
    const slots:number[] = [];
    if (life) for (let i=life.slot;i<GETTING_PAID_TIMING.reminders;i++) {
      const due = life.due_at + i * GETTING_PAID_TIMING.every_ms;
      if (localDay(due,zone) <= c.through) slots.push(due);
    }
    return slots.length ? { ...decision, slots } : {reason:'No remaining dates before the cutoff.'};
  };
  const claim = (job:string, r:VerifiedInvoice, c:Choice, at:number, zone:string, stamp:string) => {
    if (review(r,c,at,zone).stamp !== stamp) throw new Error('Invoice changed.');
    db.prepare("INSERT INTO automation_invoice_claims VALUES (?,?,?,?,?,?,?,NULL,'active')")
      .run(job,r.facts.invoice_key,stamp,c.desk,c.from,c.through,zone);
  };
  const valid = (q:Claim) => {
    if (q.mode !== 'active') return;
    try {
      const id = aiAutomationInvoiceOf(q.invoice_key)?.id;
      const r = id && book.get(id);
      if (!r || r.facts.invoice_key !== q.invoice_key) return;
      const result = evaluate(r,q.desk,q.mailbox,q.zone,q.through_day);
      if (result.stamp === q.stamp && result.to) return {r,to:result.to};
    } catch { /* An unavailable fact cannot authorise a reminder. */ }
    return;
  };
  const settings = (id:string, defaults:DishAiAutomation|undefined) => {
    const q = forCase(id);
    if (!q) return defaults;
    if (!defaults || !valid(q)) return;
    return { ...defaults, reminds_invoices:{from:q.mailbox} };
  };
  const drain = async () => {
    if (!host || !enabled()) return;
    const d = host;
    const pending = db.prepare("SELECT * FROM automation_invoice_claims WHERE case_id IS NULL AND mode='active' LIMIT 100").all() as Claim[];
    for (const q of pending) {
      const current = valid(q);
      if (!current?.r.facts.due_on) continue;
      const result = await d.store.openGettingPaidCase({
        invoice_key:q.invoice_key,dish_id:q.desk,sender:current.to,slug:q.mailbox,due_on:current.r.facts.due_on,
        time_zone:q.zone,
        reserve: id => {
          const fresh = db.prepare("SELECT * FROM automation_invoice_claims WHERE job=? AND invoice_key=? AND mode='active' AND case_id IS NULL")
            .get(q.job,q.invoice_key) as Claim|undefined;
          if (!fresh || !valid(fresh)) return false;
          return db.prepare('UPDATE automation_invoice_claims SET case_id=? WHERE job=? AND invoice_key=?').run(id,q.job,q.invoice_key).changes === 1;
        },
      });
      if (result?.opened) d.timersChanged?.();
    }
  };
  const control = (job:string, mode:Claim['mode'], key?:string) => {
    const list = db.prepare("SELECT * FROM automation_invoice_claims WHERE job=? AND mode!='released' AND (? IS NULL OR invoice_key=?)")
      .all(job,key ?? null,key ?? null) as Claim[];
    for (const q of list) {
      db.prepare('UPDATE automation_invoice_claims SET mode=? WHERE job=? AND invoice_key=?').run(mode,job,q.invoice_key);
      if (!q.case_id || !host || mode === 'active') continue;
      const d = host;
      for (const action of d.store.waitingAsks(q.case_id)) {
        if (!d.store.settleAction(action.action_id,'withdrawn') || !action.ask_id) continue;
        const ask = action.ask_id;
        queueMicrotask(() => { void d.cancelAsk?.(ask,{note:'This invoice review is no longer active.'}).catch(()=>{}); });
      }
      if (mode === 'released') d.store.closeUnworked(q.case_id);
    }
  };
  const outcome = (job:string,key:string) => {
    const q = db.prepare('SELECT * FROM automation_invoice_claims WHERE job=? AND invoice_key=?').get(job,key) as Claim|undefined;
    if (!q || !host || !valid(q)) return 'Check the invoice, recipient, sender or follow-up. Returned to you.';
    if (!q.case_id) {
      if (host.store.gettingPaidCaseOf(key)) return 'Another case owns this invoice.';
      const r = valid(q)?.r;
      return r?.facts.due_on && newGettingPaidCaseLife(key,r.facts.due_on,now(),q.zone) ? undefined : 'No dates remain. Returned to you.';
    }
    const life = host.store.caseById(q.case_id)?.life;
    if (life?.playbook === 'getting_paid' && life.state === 'says_paid') return 'The customer says they paid. The book is still open.';
    if (life?.playbook === 'getting_paid' && life.state === 'disputed') return 'Disputed. Check the invoice.';
    if (life?.playbook !== 'getting_paid' || life.closed || life.handed_over)
      return 'Case ended or handed to you. Check the open balance.';
    return;
  };
  const close = (job:string,key:string,status:string,at:number) => {
    if (status !== 'settled' && status !== 'credited' && status !== 'carried_forward') return;
    const q = db.prepare("SELECT * FROM automation_invoice_claims WHERE job=? AND invoice_key=? AND mode='active'")
      .get(job,key) as Claim|undefined;
    if (q?.case_id) host?.store.step(q.case_id,{kind:'invoice',at,fact:status});
  };
  return { close, connect:(d:InvoiceRemindersDeps) => { host=d; }, claimed, forCase, settings, senders, review, claim, drain, control, outcome,
    one,canSendOnce,mayShowOnce,reserveOnce,dispatchOnce,finishOnce };
};
export type InvoiceClaims = ReturnType<typeof createInvoiceClaims>;
