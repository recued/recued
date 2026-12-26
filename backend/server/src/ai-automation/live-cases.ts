import {
  AI_AUTOMATION_BOOKING_APPS, AI_AUTOMATION_FREE_TIMES_MAX, aiAutomationCanBook, aiAutomationPlaybookPickOf,
  bookingDayAllowed, bookingHourAllowed, bookingFreeStarts, bookingDayFreeTimesArgs,
  bookingInstant, bookingLocalDay, bookingTimeWords, RpcError, type AiAutomationBookingSetting,
  type BookingAlternatives, type BookingAlternativesRequest, type DishAiAutomation, type LiveCasesPage,
  type LiveCasesRequest, type AttentionRequest,
} from '@recued/contracts';
import type { AiAutomationServiceDeps } from './ai-automation-service.js';
import type { LostTime } from './live-case-store.js';

const fail = (why: string) => new RpcError('conflict', why, 409);
const stale = () => fail('This request changed. Refresh the case and check the latest email.');
const words = (first: number, second: number, zone: string) =>
  `That time is no longer available. Would ${bookingTimeWords(first,zone)} or ${bookingTimeWords(second,zone)} (${zone}) work for you?`;
const possible = (times: readonly number[], wanted: number, zone: string, now: number) => {
  const day = bookingLocalDay(wanted,zone);
  return [...new Set(times.filter(t => t > now && t !== wanted && bookingLocalDay(t,zone) === day))]
    .sort((a,b) => Math.abs(a-wanted) - Math.abs(b-wanted) || a-b).slice(0,2).sort((a,b) => a-b);
};

export const createLiveCases = (deps: AiAutomationServiceDeps, now: () => number,
  settingsOf: (id: string) => DishAiAutomation | undefined, nameOf: (session: string | null) => string | undefined) => {
  const store = deps.store;
  const sourceKey = (ref: { slug: string; record_id: string }) =>
    store.live.sourceKey(ref.slug, ref.record_id, deps.mailboxIncarnation?.(ref.slug) ?? undefined);
  const zoneOf = () => deps.ownerTimeZone?.() ?? 'UTC';
  const settingsFor = (id: string) => {
    const settings = settingsOf(id);
    return !deps.isPaused() && settings?.switched_over && !settings.paused ? settings : undefined;
  };
  const matches = (id: string, row: Pick<LostTime,'app'|'event_type'|'zone'|'wanted'>) => {
    const settings = settingsFor(id);
    if (!settings || !aiAutomationCanBook(aiAutomationPlaybookPickOf(settings))) return;
    const booking = settings.booking;
    if (booking?.app !== row.app || booking.event_type !== row.event_type || zoneOf() !== row.zone ||
        !bookingDayAllowed(booking,bookingLocalDay(row.wanted,row.zone))) return;
    return booking;
  };
  const describe = (loss: LostTime, dish: string) => {
      const current = sourceKey(loss) === loss.source_key ? matches(dish,loss) : undefined;
      const show = current?.prepare_alternatives && loss.first && loss.second &&
        deps.availableAt?.(dish,loss.first) !== false && deps.availableAt?.(dish,loss.second) !== false && bookingHourAllowed(current,loss.first,loss.zone) && bookingHourAllowed(current,loss.second,loss.zone) && loss.automatic && !loss.kept && loss.first && loss.first > now()
        && loss.second && loss.second > now();
      return { id:loss.id, wanted:bookingTimeWords(loss.wanted,loss.zone) + ' (' + loss.zone + ')',
        ...(show && { draft:words(loss.first!,loss.second!,loss.zone) }), ...(loss.kept && { kept:true }) };
  };
  const attention = (r: AttentionRequest) => {
    store.assertUnlocked();
    return store.live.attention(r, id => deps.automationName?.(id), nameOf, describe);
  };
  const page = (r: LiveCasesRequest): LiveCasesPage => {
    store.assertUnlocked();
    if (!deps.dishById(r.automation_id)?.ai_automation) throw fail('This automation is no longer available.');
    const result = store.live.page(r, nameOf, loss => describe(loss, r.automation_id));
    for (const item of result.cases) {
      const reminder=store.caseSteps.reminder(r.automation_id,item.case_id);
      if (reminder) item.follow_up=reminder;
    }
    if (r.review) {
      const rows = store.logOf(r.automation_id,501).filter(({action}) => action.decided_at >= result.since);
      const impact=store.evidence.impacts(r.automation_id,result.since,
        settingsFor(r.automation_id)?.case_alerts?.find(alert=>alert.on==='no_reply')?.minutes);
      result.review = {
        versions:true,afternoons:impact.afternoons,
        ...(store.caseSteps.hasFollowUpLinks(r.automation_id)===false && {reminders:impact.reminders}),
        actions:rows.slice(0,500).map(({action:a}) => ({
          case_id:a.case_id, at:a.decided_at,
          ...(a.grid && { incident:a.grid.incident_rank, rank:a.grid.action_rank }),
          ran:a.decision === 'run' || a.outcome === 'went' || !!a.grid?.notify_first,
          corrected:a.corrected_at !== undefined || a.outcome === 'edited' || a.outcome === 'denied',
        })),
        more:rows.length>500, conflicts:store.live.review(r.automation_id,result.since),
      };
    }
    return result;
  };
  // Called only on a successful free-time read that did not include the chosen slot. No second
  // read, turn, send, booking or approval is initiated in response to a failed booking.
  const lost = (caseId:string, setting:AiAutomationBookingSetting, wanted:number, zone:string, listed:unknown[],
    attached:ReadonlyArray<{slug:string;record_id:string}>) => {
    // A turn can see a capped list. A time past its end is unknown, not evidence of a conflict.
    if (!attached.length || wanted <= now()) return;
    const item = store.live.message(caseId);
    const held = store.caseById(caseId);
    if (!item || item.answered_at !== null || !attached.some(a=>a.slug===item.slug && a.record_id===item.record_id)
      || !held || held.life.playbook !== 'booking' || held.life.closed || held.life.handed_over || held.life.booking
      || held.forged || held.life.booking_run) return;
    const { app, event_type } = setting;
    const booking = matches(held.dish_id,{app,event_type,wanted,zone});
    if (!booking) return;
    const times = listed.map(bookingInstant).filter((t):t is number => t !== undefined);
    if (times.length !== listed.length || times.includes(wanted) ||
        (times.length >= AI_AUTOMATION_FREE_TIMES_MAX && wanted > Math.max(...times))) return;
    store.live.recordLoss({case_id:caseId,slug:item.slug,record_id:item.record_id,source_key:sourceKey(item),wanted,app,event_type,zone,
      alternatives:possible(times.filter(t=>bookingHourAllowed(booking,t,zone) && deps.availableAt?.(held.dish_id,t) !== false),wanted,zone,now()), automatic:!!booking.prepare_alternatives && !!setting.prepare_alternatives });
  };

  const check = (r: BookingAlternativesRequest) => {
    store.assertUnlocked();
    const held = store.caseById(r.case_id);
    const loss = store.live.conflict(r.case_id,r.conflict_id);
    const message = store.live.message(r.case_id);
    if (!loss || !held?.chat_session_id || held.dish_id !== r.automation_id || held.life.playbook !== 'booking' ||
        held.life.closed || held.life.taken_over || held.life.booking || held.life.booking_run || held.forged ||
        !message || message.slug !== loss.slug || message.record_id !== loss.record_id || message.answered_at !== null ||
        sourceKey(message) !== loss.source_key || !deps.readMail(message) || store.waitingAsks(r.case_id).length || store.caseNotifyItems(r.case_id).length) throw stale();
    const booking = matches(r.automation_id,loss);
    if (!booking) throw stale();
    return { loss, booking, chat:held.chat_session_id };
  };
  const saving = new Set<string>();
  const alternatives = async (r: BookingAlternativesRequest): Promise<BookingAlternatives> => {
    const {loss,booking,chat} = check(r);
    if (loss.kept) throw fail('A draft is already in the case Chat.');
    const day = bookingLocalDay(loss.wanted,loss.zone);
    const op = AI_AUTOMATION_BOOKING_APPS[booking.app].free_times.operation_id.split('/').at(-1)!.split('.').slice(1).join('.');
    const read = await deps.bookingAppRead?.(booking.app,op,bookingDayFreeTimesArgs({booking,day,now:now()}));
    const times = read && 'result' in read
      ? bookingFreeStarts(booking.app, read.result) : undefined;
    if (!times) throw fail('Could not verify openings. Check the booking connection.');
    const fresh = check(r);
    if (fresh.loss.kept || saving.has(loss.id) || fresh.chat !== chat) throw stale();
    if (times.includes(loss.wanted)) throw fail('The original time is available again. Review the request in Chat.');
    const [first,second] = possible(times.filter(t=>bookingHourAllowed(fresh.booking,t,loss.zone) && deps.availableAt?.(r.automation_id,t) !== false),loss.wanted,loss.zone,now());
    if (!first || !second) throw fail('Fewer than two other openings on that day. Choose another day in Chat.');
    const body = words(first,second,loss.zone);
    if (r.reviewed === undefined) return {body,kept:false,chat_session_id:chat};
    if (r.reviewed !== body) throw fail('The openings changed. Check the available times again.');
    saving.add(loss.id);
    try {
      const kept = await deps.keepDraft?.({ session_id:chat, body,
        answers:{slug:loss.slug,record_id:loss.record_id}, key:'alternatives:' + loss.id });
      if (!kept) throw fail('The draft could not be saved. Check the case Chat.');
      store.live.kept(loss.id,loss.case_id);
      return { body, kept:true, chat_session_id:chat };
    } finally {
      saving.delete(loss.id);
    }
  };
  return {page, lost, alternatives, attention, check, settingsFor};
};
