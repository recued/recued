import { type AttentionCase, type OfferReview, type ServerPendingAsk, type ChatPlanRecord } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { FlowCall } from './flow-model.js';

export interface CaseActionOptions {
  call: FlowCall;
  beginWork: () => () => void;
  active: () => boolean;
  close: (receipt?: string, rule?:string) => void;
}

type Approval = { ask: ServerPendingAsk; plan?: ChatPlanRecord['plan'] };
const changed = () => new Error('This request changed. Go back and check the case again.');
const planBody = (record?: Approval) => {
  const plan = record?.plan;
  const body = (plan?.args as {body?:unknown}|undefined)?.body;
  return plan?.editable_args?.includes('body') && typeof body === 'string' ? body : undefined;
};
const heldReply = async (call: FlowCall, row: AttentionCase): Promise<Approval> => {
  const { asks } = await call('notification.pending_asks', undefined);
  const ask = asks.find(item => row.reminder_ask_id ? item.ask_id === row.reminder_ask_id :
    item.ai_automation?.case_id === row.case_id && !item.ai_automation.notify_first &&
      !item.ai_automation.handed_over && item.chat_plan?.session_id === row.chat_session_id && item.chat_plan);
  if (!ask || ask.paused || ask.secret_prompt || ask.note_prompt || ask.owner_review) throw changed();
  if (row.reminder_ask_id && row.playbook === 'getting_paid' && ask.options.some(opt=>opt.id==='yes')) return {ask};
  const target = ask.chat_plan;
  if (!target || row.playbook !== 'support' || !ask.options.some(opt=>opt.id==='approve')) throw changed();
  const {plans} = await call('chat.plans.pending.list', undefined);
  const record = plans.find(p => p.plan.plan_id === target.plan_id && p.plan.session_id === target.session_id);
  if (!record?.payload_available || record.plan.status !== 'proposed' || record.plan.tool !== 'case.reply') throw changed();
  const args = record.plan.args as {to?:unknown;body?:unknown;draft?:unknown};
  if (args.draft || typeof args.to !== 'string' || typeof args.body !== 'string' ||
      !ask.details?.some(d=>d.label==='To' && d.value===args.to) ||
      !ask.details.some(d=>d.label==='Reply' && d.value===args.body)) throw changed();
  return {ask, plan:record.plan};
};

const button = (key:string, label:string, main=false) =>
  `<button type="button" class="${main?'cd-primary':''}" data-decision="${key}">${e(label)}</button>`;

export const decisionLabel = (row: AttentionCase) => {
  if (row.pending) {
    if (row.reminder_ask_id && row.playbook === 'getting_paid') return 'Review reminder';
    if (row.playbook === 'support' && row.chat_session_id && row.reply_pending) return 'Review reply';
    return;
  }
  if (row.conflict && !row.conflict.kept) return 'Review other times';
};

/** Both routes and the case itself use this exact owner review. Approving is never a replayable read. */
export function openCaseDecision(host: HTMLElement, row: AttentionCase, options: CaseActionOptions) {
  const { call, close, active } = options;
  const input = { automation_id:row.automation_id, case_id:row.case_id };
  let afternoons=false;
  const offerArgs = () => ({ ...input, conflict_id:row.conflict?.id ?? '', ...(afternoons && {afternoons:true as const}) });
  let offer: OfferReview | undefined;
  let pending: Approval | undefined;
  let edit: string | undefined;
  let busy = false;
  let writing = false;
  const paint = (html:string, focus='back') => {
    if (!active()) return;
    host.innerHTML = html;
    host.querySelector<HTMLElement>(`[data-decision="${focus}"]`)?.focus({preventScroll:true});
  };
  const review = () => {
    const body = offer?.body ?? (pending?.ask.chat_plan?.changeable ? planBody(pending) : undefined);
    const invoice = !!row.reminder_ask_id;
    const support = pending?.plan && pending.ask.details?.map(d=>
      `<strong>${e(d.label)}</strong><div class="cd-text">${e(d.label==='Reply' && edit!==undefined?edit:d.value)}</div>`).join('');
    const reply = offer ? `<strong>To ${e(offer.recipient)}</strong><p>${e(offer.subject)}</p>
      <div class="cd-text">${e(offer.body)}${offer.footer?`<p>${e(offer.footer)}</p>`:''}</div>` :
      support ? support : pending ? `<strong>${e(pending.ask.title ?? 'Review request')}</strong><div class="cd-text">${e(pending.ask.text)}</div>
        ${edit !== undefined ? `<strong>Your edited reply</strong><div class="cd-text">${e(edit)}</div>`:''}` : '';
    paint(`${afternoons?'<p>Only this reply · Starts from noon to before 5 pm in your time zone.</p>':''}${reply}<p>${offer?'Sends one reply after checking the calendar again. No appointment will be booked.':
      invoice?'Checks the invoice again before sending a reminder.':'Approves this reply only.'}</p>
      <div class="cd-actions">${button('send',offer?'Send reply':invoice?'Approve reminder':'Approve reply',true)}
      ${body===undefined?'':button('edit','Edit reply')}
      ${offer?.afternoon_option && !afternoons ? button('afternoon','Only offer afternoons this time'):''}${button('back','Back')}</div>`);
  };
  const run = async (task:()=>Promise<void>, send=false) => {
    if (busy || !active()) return;
    busy = true;
    writing = send;
    const done = send ? options.beginWork() : undefined;
    paint(`<p role="status">${send?'Checking before sending…':row.pending?'Checking this approval…':'Checking openings…'}</p>`);
    try { await task(); }
    catch (err) {
      if (active()) paint(`<p role="alert">${e(humanizeRpcError(err))}</p>
        ${send?'<p>Check the case and sent mail before trying again.</p>':''}
        <div class="cd-actions">${button('back','Back')}${row.pending?'<a href="#approvals">Open Approvals</a>':''}</div>`);
    } finally { busy = writing = false; done?.(); }
  };
  const send = async () => {
    if (offer) {
      const result = await call('ai_automation.case.offer', { ...offerArgs(),
        confirm:{review_id:offer.review_id,body:offer.body} }, {replay:false,timeout:120_000});
      if (!result.sent) throw changed();
      if (active()) close('Reply sent. Waiting for a choice. No appointment has been booked.',afternoons?'afternoons':undefined);
    } else if (pending) {
      const original = pending;
      const fresh = await heldReply(call,row);
      if (!active()) return;
      if (fresh.ask.ask_id !== original.ask.ask_id || fresh.ask.text !== original.ask.text ||
          fresh.ask.title !== original.ask.title || JSON.stringify(fresh.ask.details)!==JSON.stringify(original.ask.details) ||
          fresh.plan?.args_hash !== original.plan?.args_hash || fresh.plan?.plan_id !== original.plan?.plan_id) throw changed();
      if (original.plan) {
        const response = await call('chat.plan.approve', {plan_id:original.plan.plan_id,
          ...(edit !== undefined && {edited_args:{body:edit}})}, {replay:false,timeout:120_000});
        if (response.plan?.status !== 'approved') throw changed();
      } else {
        const submitted = await call('notification.submitAnswer', {ask_id:original.ask.ask_id, option_id:'yes'}, {replay:false,timeout:120_000});
        if (!submitted?.ok) throw changed();
      }
      // The approval and delivery have separate receipts. The first answer may have come from another device.
      if (active()) close('Decision submitted. Check the case history for the result.');
    }
  };
  host.onclick = event => {
    const act = (event.target as Element).closest<HTMLElement>('[data-decision]')?.dataset.decision;
    if (busy || !act || !active()) return;
    if (act==='back') { host.onclick=null; close(); return; }
    if (act==='send') void run(send,true);
    if (act==='cancel') review();
    if (act==='afternoon' && offer?.afternoon_option) {
      afternoons=true;
      void run(async()=>{
        offer=await call('ai_automation.case.offer',offerArgs());
        if (active()) review();
      });
    }
    if (act==='edit') {
      const body = edit ?? offer?.body ?? planBody(pending);
      if (body===undefined) return;
      paint(`<label>Edit reply<textarea data-decision="message" rows="6" maxlength="${offer?4096:20000}">${e(body)}</textarea></label>
        ${offer?'<p>Keep both times in the reply. They will be checked again.</p>':''}
        <div class="cd-actions">${button('recheck','Review changes',true)}${button('cancel','Cancel')}</div>`,'message');
    }
    if (act==='recheck') {
      const body = host.querySelector('textarea')?.value.trim();
      if (!body) { host.querySelector('textarea')?.focus(); return; }
      void run(async () => {
        if (offer) offer = await call('ai_automation.case.offer',{...offerArgs(),edit:{review_id:offer.review_id,body}});
        else edit = body;
        if (active()) review();
      });
    }
  };
  void run(async () => {
    if (row.pending) pending = await heldReply(call,row);
    else offer = await call('ai_automation.case.offer',offerArgs());
    if (active()) review();
  });
  return { writing:()=>writing };
}
