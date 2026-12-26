import { formatReminderDay, formatReminderWhen, isDateOnlyDue } from '@recued/contracts';
import { localDay } from './check-capability.js';
import { reviewWords, type ChatReviewLanguage } from './chat-review-language.js';

export function taskReport(lang:ChatReviewLanguage,kind:'open'|'due_week',zone:string,now:number,
  tasks:readonly {title:string}[],deadlines?:readonly (number|null|undefined)[]) {
  const say=reviewWords(lang);
  const heading=kind==='open' ? say('Open Recued tasks','Tareas pendientes de Recued','Recued の未完了タスク','Recued 未完成的任務')
    : say('Open Recued tasks due this week (Monday to Sunday)',
      'Tareas pendientes de Recued que vencen esta semana (de lunes a domingo)',
      '今週（月曜から日曜）が期限の Recued の未完了タスク','Recued 本週到期的未完成任務（週一至週日）');
  const list=tasks.slice(0,50).map((task,index)=>{
    const title='• '+task.title.replace(/[\r\n]/g,' ');
    const due=deadlines?.[index];
    if (due==null) return title;
    const dateOnly=isDateOnlyDue(due);
    if (lang==='en') return title+' · '+(dateOnly ? formatReminderDay : formatReminderWhen)(due,zone,now);
    // A date-only deadline is a calendar day in UTC, even west of UTC.
    const timeZone=dateOnly ? 'UTC' : zone;
    const date=localDay(due,timeZone);
    const weekday=new Intl.DateTimeFormat(lang==='zh'?'zh-Hant':lang,{timeZone,weekday:'long'}).format(due);
    const clock=dateOnly ? '' : new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(due);
    return title+' · '+(lang==='es' ? weekday+' '+date+(clock?' a las '+clock:'') : date+'（'+weekday+'）'+clock);
  });
  const more=say('Showing the first 50. Open Tasks for the full list.','Se muestran las primeras 50. Abre Tareas para ver todas.',
    '最初の50件です。すべて見るにはタスクを開いてください。','只顯示前 50 項。請開啟任務查看完整清單。');
  return [heading+' · '+tasks.length,...list,...(tasks.length>list.length?[more]:[])].join('\n');
}

// Keep the count and status paired. A follow-up question may quote the
// references only when every row agrees with the same report format.
export const invoiceWords={
  en:{heading:(n:number)=>n+' overdue',open:'open',due:'due ',noDate:'no due date',noName:'Name unavailable'},
  es:{heading:(n:number)=>n+(n===1?' factura vencida':' facturas vencidas'),open:'pendiente',due:'vence el ',noDate:'sin fecha de vencimiento',noName:'Nombre no disponible'},
  ja:{heading:(n:number)=>'支払期限を過ぎた請求書 '+n+'件',open:'未払い',due:'支払期限 ',noDate:'支払期限なし',noName:'名前不明'},
  zh:{heading:(n:number)=>'逾期發票 '+n+' 張',open:'未付清',due:'到期日 ',noDate:'無到期日',noName:'無法取得姓名'},
};

export function invoiceHeading(lang:ChatReviewLanguage,n:number,at:number,timeZone:string) {
  const stamp=lang==='en' ? new Date(at).toLocaleString('en-US',{timeZone})
    : localDay(at,timeZone)+' '+new Date(at).toLocaleTimeString('en-GB',{timeZone,hourCycle:'h23'});
  return [invoiceWords[lang].heading(n),'Invoice Book',stamp,timeZone].join(' · ');
}

export function priorInvoiceReport(header:string) {
  const count=Number(/\d{1,3}/u.exec(header)?.[0]);
  if (!count || count>100) return;
  for (const {heading,open} of Object.values(invoiceWords))
    if (header.startsWith(heading(count)+' · Invoice Book · ')) return {count,open};
}
