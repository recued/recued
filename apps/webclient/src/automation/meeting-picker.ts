import { calendarDayMs, calendarWallClockValue, DAY_MS, eventSpanIn, type ChatCalendarRefInput } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import type { FlowCall } from './flow-model.js';

// Browse one day on one calendar. Only the owner can choose a row, and
// only its reference and the delay cross into the private review.
export function meetingPicker(form:HTMLFormElement, call:FlowCall, current:ChatCalendarRefInput, zone:string, now:number) {
  const calendar=form.querySelector<HTMLSelectElement>('[name=calendar]')!;
  const date=form.querySelector<HTMLInputElement>('[name=meeting-day]')!;
  const rows=form.querySelector<HTMLElement>('[data-meetings]')!;
  const status=form.querySelector<HTMLElement>('[role=status]')!;
  const retry=form.querySelector<HTMLButtonElement>('[data-retry]')!;
  const more=form.querySelector<HTMLButtonElement>('[data-more]')!;
  const clock=new Intl.DateTimeFormat(undefined,{timeZone:zone,hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  const stamp=(at:number)=>calendarWallClockValue(at,zone).slice(0,10);
  const time=(at:number)=>(stamp(at)===date.value?'':stamp(at)+' ')+clock.format(at);
  date.value=stamp(now);
  const page=50;
  let version=0, offset=0;
  const refs=new Map<HTMLInputElement,ChatCalendarRefInput>();
  const seen=new Set<string>();
  const load=async (append=false)=>{
    const token=++version;
    const fresh=()=>token===version && rows.isConnected;
    more.hidden=retry.hidden=true;
    if (!append) {
      offset=0;
      rows.replaceChildren();
      refs.clear();
      seen.clear();
    }
    try {
      if (!calendar.options.length) {
        status.textContent='Reading calendars…';
        const {instances}=await call('collection.calendar.list',undefined);
        if (!fresh()) return;
        for (const c of instances) {
          if (c.platform!=='calendar') continue;
          const option=form.ownerDocument.createElement('option');
          option.textContent=option.value=c.slug;
          option.selected=c.slug===current.slug;
          calendar.add(option);
        }
        if (!calendar.options.length) {
          retry.hidden=false;
          status.textContent='No calendars available. Check your connections.';
          return;
        }
        calendar.disabled=date.disabled=false;
      }
      const slug=calendar.value, day=calendarDayMs(date.value);
      if (!slug || day===null) {
        status.textContent='Choose a calendar and date.';
        return;
      }
      const {start:from,end:before}=eventSpanIn({start_at:day,end_at:day+DAY_MS,is_all_day:true},zone);
      status.textContent='Reading meetings…';
      const result=await call('collection.list',{platform:'calendar',slug,calendar_window:{from,before},
        filters:{status:'confirmed',is_all_day:false},offset,limit:page});
      if (!fresh()) return;
      if (result.source_freshness?.stale) throw new Error('Calendar needs a refresh.');
      for (const {record_id,hot_fields:h} of result.records) {
        const {start_at:start,end_at:end}=h;
        if (!record_id || seen.has(record_id) || (slug===current.slug && record_id===current.record_id) ||
            h.status!=='confirmed' || h.is_all_day || h.private || h.marked_private ||
            typeof start!=='number' || typeof end!=='number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start>=before || end<=from || end<=start || end+DAY_MS<=now) continue;
        seen.add(record_id);
        const title=typeof h.summary==='string' && h.summary.trim() || 'Untitled meeting';
        rows.insertAdjacentHTML('beforeend','<label><input type="radio" name="occurrence"><span><bdi>'+e(title)+
          '</bdi><br>'+e(time(start)+' – '+time(end))+'</span></label>');
        refs.set(rows.lastElementChild!.querySelector('input')!,{slug,record_id});
      }
      offset+=result.records.length;
      more.hidden=result.records.length<page;
      status.textContent=refs.size?'':more.hidden?'No other confirmed meetings. Try another day or calendar.':'Load more to see other meetings.';
    } catch {
      if (!fresh()) return;
      rows.replaceChildren();
      refs.clear();
      retry.hidden=false;
      status.textContent='Couldn’t verify these meetings. Refresh the calendar and try again.';
    }
  };
  form.oninput=()=>{ form.querySelector<HTMLElement>('[role=alert]')!.textContent=''; };
  date.oninput=calendar.onchange=()=>void load();
  more.onclick=()=>void load(true);
  retry.onclick=()=>void load();
  void load();
  return ()=>{
    const chosen=rows.querySelector<HTMLInputElement>('input:checked');
    const event=chosen && refs.get(chosen);
    if (!event) throw new Error('Choose a meeting to review.');
    return event;
  };
}
