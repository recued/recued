/** One paired owner's approval, tied to an exact calendar read and the case's last email.
 * No public recipient, tool name, account or gate arguments. Review handles expire on restart. */
import { createHash, randomUUID } from 'node:crypto';
import { planApproval } from '@recued/gateway';
import {
  AI_AUTOMATION_BOOKING_APPS, AI_AUTOMATION_REPLY_TOOL, RpcError, aiAutomationAddressOf,
  aiAutomationReplySettles, aiAutomationListHas, aiAutomationAiLine, aiAutomationFreeTimesDay, aiAutomationTurnSource, bookingDayAllowed, bookingHourAllowed,
  bookingDayFreeTimesArgs, bookingFreeStarts, bookingLocalDay, bookingTimeWords, gridAdmission,
  type AiAutomationPreparedCall, type ExecutionSource, type OfferRequest, type OfferReview, type ChatDispatchResult,
} from '@recued/contracts';
import { mailChatAnswerSubject } from '../mail-chat-door/answers.js';
import { aiAutomationReplyReconciliationId } from './case-reply.js';
import { aiAutomationSenderKey } from './ai-automation-store.js';
import type { AiAutomationServiceDeps } from './ai-automation-service.js';
import type { createLiveCases } from './live-cases.js';

const conflict = (message: string) => new RpcError('conflict', message, 409);
const stale = () => conflict('The request or the openings changed. Check the latest email and review the times again.');
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

interface Review {
  at: number;
  basis: string;
  openings: number[];
  bodyHash: string;
  edited: boolean;
}

export const createCaseOffers = (
  deps: AiAutomationServiceDeps, now: () => number, live: ReturnType<typeof createLiveCases>,
  prepare: (input: { source: ExecutionSource; tool_name: string; args: unknown; attached: {slug:string; record_id:string}[] }) =>
    Promise<AiAutomationPreparedCall | undefined>,
  send: (input: { source: ExecutionSource; args: unknown; owner_edits?: string[]; beforeSend: () => void }) =>
    Promise<ChatDispatchResult>,
) => {
  const reviews = new Map<string, Review>();
  const sending = new Set<string>();
  const state = (r: OfferRequest) => {
    const { loss, chat, booking } = live.check(r);
    const settings = live.settingsFor(r.automation_id);
    const dish = deps.dishById(r.automation_id);
    const held = deps.store.caseById(r.case_id);
    const ref = { slug: loss.slug, record_id: loss.record_id };
    const mail = deps.readMail(ref);
    const to = aiAutomationAddressOf(mail?.from ?? '');
    if (!held || !dish || !settings?.model_source_id || !mail || held.life.handed_over ||
        !to || aiAutomationListHas(settings.blocked,to) || mail.sender_check !== 'pass' || mail.reply_to !== 'from' || mail.send_capable === false ||
        held.sender_key !== aiAutomationSenderKey(to) || mail.automatic || deps.ownAddresses().has(to) ||
        to === aiAutomationAddressOf(mail.mailbox_address) || !deps.sendMail || loss.kept) {
      throw conflict('Review this message in the case Chat. It cannot be sent from here.');
    }
    const claim=deps.sendClaimStatus?.(aiAutomationReplyReconciliationId(r.case_id,aiAutomationReplySettles('reply',ref)));
    if (claim && claim!=='not_sent' && claim!=='released') {
      throw conflict('An earlier reply may have gone out. Check your sent mail and Chat before replying.');
    }
    const subject = mailChatAnswerSubject(mail.subject ?? '');
    const footer = aiAutomationAiLine(settings);
    const basis = digest([r.case_id, r.automation_id, loss.id, ref, chat, mail, settings, deps.store.evidence.head(r.automation_id)?.id, dish.recipe_id, held.updated_at, held.rank, r.afternoons]);
    return { loss, booking, settings, dish, held, ref, chat, mail, to, subject, footer, basis };
  };
  const openingsFor = async (r: OfferRequest, basis: string) => {
    const { loss, booking } = state(r);
    const op = AI_AUTOMATION_BOOKING_APPS[booking.app].free_times.operation_id.split('.').slice(1).join('.');
    const midnight = Date.parse(bookingLocalDay(loss.wanted, loss.zone) + 'T00:00:00Z');
    const proposed: number[] = [];
    // A bounded calendar search, in local date order. Never widen an owner's permitted days.
    for (let offset = 0; offset < 7 && proposed.length < 2; offset++) {
      const day = new Date(midnight + offset * 86_400_000).toISOString().slice(0,10);
      if ('refusal' in aiAutomationFreeTimesDay(day, {now:now(), zone:loss.zone})) break;
      if (!bookingDayAllowed(booking,day)) continue;
      if (state(r).basis !== basis) throw stale();
      const read = await deps.bookingAppRead?.(booking.app, op, bookingDayFreeTimesArgs({booking, day, now:now()}));
      const times = read && 'result' in read ? bookingFreeStarts(booking.app, read.result) : undefined;
      if (!times) throw conflict('Could not verify the calendar. Check the booking connection.');
      if (times.includes(loss.wanted)) throw conflict('The original time is available again. Review the request in Chat.');
      const possible = [...new Set(times.filter(t => t > now() && deps.availableAt?.(r.automation_id,t) !== false && bookingLocalDay(t,loss.zone) === day &&
        bookingHourAllowed(r.afternoons ? {afternoons_only:true} : booking,t,loss.zone)))];
      possible.sort((a,b) => Math.abs(a-loss.wanted) - Math.abs(b-loss.wanted) || a-b);
      proposed.push(...possible.slice(0,2-proposed.length));
    }
    if (state(r).basis !== basis) throw stale();
    if (proposed.length < 2) throw conflict('Fewer than two openings in the next seven days from the requested date. Choose another day in Chat.');
    return proposed.sort((a,b)=>a-b);
  };
  return async (r: OfferRequest): Promise<OfferReview> => {
    for (const [id, item] of reviews) if (item.at <= now() - 10 * 60_000) reviews.delete(id);
    const {basis, loss, settings, dish, held, ref, chat, mail, to, subject, footer} = state(r);
    const input = r.confirm ?? r.edit;
    const previous = input && reviews.get(input.review_id);
    if (input && (!previous || previous.basis !== basis ||
        (r.confirm && previous.bodyHash !== digest(input.body)))) throw stale();
    if (sending.has(r.case_id)) throw conflict('This reply is already being sent.');
    // An edit replaces the original approval even while the calendar read is in flight.
    if (input) reviews.delete(input.review_id);
    const review_id = randomUUID();
    const present = (times: number[]) => times.map(t => bookingTimeWords(t, loss.zone) + ' (' + loss.zone + ')');
    if (!r.confirm) {
      const times = await openingsFor(r,basis);
      if (previous && (previous.at <= now()-600_000 ||
          times[0] !== previous.openings[0] || times[1] !== previous.openings[1])) throw stale();
      const openings = present(times);
      const body = r.edit?.body.trim() ?? `That time is no longer available. Would ${openings[0]} or ${openings[1]} work for you?`;
      if (openings.some(slot => !body.includes(slot))) {
        throw conflict('Keep both verified times in the reply. You can edit the wording around them.');
      }
      if (reviews.size >= 100) reviews.delete(reviews.keys().next().value!);
      reviews.set(review_id, {at:now(), basis, openings:times, bodyHash:digest(body), edited:!!r.edit});
      return {review_id, recipient:to, subject, body, openings, ...(footer && {footer}), afternoon_option:!settings.booking?.afternoons_only, sent:false};
    }
    if (!previous) throw stale();
    sending.add(r.case_id);
    let logged: string | undefined;
    try {
      const body = r.confirm.body;
      const source = aiAutomationTurnSource({dish_id:dish.dish_id, recipe_id:dish.recipe_id, settings, case_id:held.case_id,
        incident_rank:held.rank, sender_check:mail.sender_check, playbook:'booking'});
      const prepared = await prepare({source, tool_name:AI_AUTOMATION_REPLY_TOOL, attached:[ref], args:{body}});
      if (!prepared?.ok) throw conflict(prepared?.detail ?? 'This reply cannot be sent.');
      if (prepared.args.body !== body || prepared.args.to !== to || prepared.args.draft || prepared.args.reminder) throw stale();
      const decision = gridAdmission({
        source, op: AI_AUTOMATION_REPLY_TOOL, risk:'write', args:prepared.args, terms:prepared.terms,
        base:{verdict:'ask', risk_tier:'write', detail:'', authorization_provenance:{pre_lift_approval:'ask'}},
        ownerAlwaysAsks:'You reviewed this reply in the case.',
        ...(prepared.reading && {draft:prepared.reading}), ...(prepared.send_rule && {sendRule:prepared.send_rule}),
      });
      const grid = decision?.grid;
      if (grid?.action !== 'ask') throw conflict('Your approval rules block this reply.');
      const times = await openingsFor(r,basis);
      if (times[0] !== previous.openings[0] || times[1] !== previous.openings[1]) throw stale();
      const response = await send({source, args:prepared.args, ...(previous.edited && {owner_edits:['body']}),
        beforeSend: () => {
          if (state(r).basis !== basis || times.some(t => t <= now() || deps.availableAt?.(r.automation_id,t) === false) || previous.at <= now()-600_000) throw stale();
          logged = deps.store.logAction({case_id:r.case_id, dish_id:r.automation_id, session_id:chat,
            turn_id:'offer:'+review_id, tool_name:AI_AUTOMATION_REPLY_TOOL, grid,
            args_hash:planApproval.computePlanArgsHash(prepared.args), settles:prepared.settles})?.action_id;
          if (!logged) throw stale();
        }});
      if (!response.ok) throw conflict(response.detail ?? 'Check the reply in Chat before trying again.');
      const receipt = response.result as { sent?:boolean; already_sent?:boolean } | undefined;
      if (receipt?.already_sent) {
        if (logged) deps.store.settleAction(logged,'withdrawn');
        logged=undefined;
        throw conflict('An earlier reply already went out. This offer was not sent. Check sent mail and the case history.');
      }
      if (!logged || receipt?.sent !== true) throw stale();
      deps.store.settleAction(logged, previous.edited ? 'edited' : 'approved');
      logged = undefined;
      if (r.afternoons && deps.store.caseById(r.case_id)) deps.store.evidence.recordEvent(r.automation_id,r.case_id,'afternoons');
      return {review_id, recipient:to, subject, body, openings:present(times), ...(footer && {footer}), sent:true};
    } finally {
      if (logged) deps.store.settleAction(logged,'failed');
      sending.delete(r.case_id);
    }
  };
};
