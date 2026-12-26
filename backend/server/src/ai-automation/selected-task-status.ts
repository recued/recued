import {
  AUTOMATION_SELECTION_LIMIT, parseQualifiedWorkEntityId, RECUED_BUILTIN_SOURCE_ID, type ToolCall,
} from '@recued/contracts';

const local = RECUED_BUILTIN_SOURCE_ID('task');
const record = (raw:unknown):Record<string,unknown> =>
  raw && typeof raw==='object' && !Array.isArray(raw) ? raw as Record<string,unknown> : {};

function quantity(word:string|undefined,numbers:string) {
  if (!word) return;
  return /^\d+$/u.test(word) ? Number(word) : numbers.split(' ').indexOf(word.toLowerCase());
}

// Match the whole question. A date, a filter or a second request needs
// normal interpretation. These words can remove an offer, never grant a read.
function statusQuestion(words:string) {
  const text=words.trim().replace(/\s+/gu,' ').replace(/[?.。!]+$/u,'');
  const english=text.replace(/^(?:please |can you |could you )?(?:show me |tell me )?/iu,'').replace(/ (?:right )?now$/iu,'');
  const en=/^which (?:of )?(?:these|those|the selected|my selected)(?: (\d+|two|three|four|five|six|seven|eight|nine|ten))? (?:recued )?tasks are (?:still |currently )?(?:open|pending|unfinished|done|complete|completed)$/iu.exec(english);
  if (en || /^(?:(?:what['’]s|what is|check) )?the (?:current )?status of (?:these|those|the selected|my selected) tasks$/iu.test(english))
    return {locale:'en-US' as const,count:quantity(en?.[1],'zero one two three four five six seven eight nine ten')};
  const es=/^¿?cu[aá]les de (?:(?:estas|esas)(?: (\d+|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez))? tareas|las tareas seleccionadas) (?:siguen|est[aá]n) (?:abiertas|pendientes|terminadas|completadas)$/iu.exec(text);
  if (es) return {locale:'es' as const,count:quantity(es[1],'cero una dos tres cuatro cinco seis siete ocho nueve diez')};
  if (/^(?:這些|这些|所選|所选)(?:任務|任务)(?:中|裡|里)?(?:還|还)?有哪些(?:還|还)?(?:沒完成|没完成|未完成|已完成)$/u.test(text))
    return {locale:/这|选|务|还|没/u.test(text)?'zh-CN' as const:'zh-TW' as const};
  if (/^(?:これらの|選択した)タスク(?:のうち|で)、?(?:まだ)?(?:未完了|完了済み)の(?:もの|タスク)はどれ(?:ですか)?$/u.test(text))
    return {locale:'ja' as const};
}

const labels = {
  'en-US':['Recued tasks','Open','Done','I couldn’t verify every selected task. Please select the tasks again.'],
  es:['Tareas de Recued','Pendiente','Completada','No pude verificar todas las tareas. Vuelve a seleccionarlas.'],
  'zh-TW':['Recued 任務','未完成','已完成','無法確認所有任務，請重新選擇。'],
  'zh-CN':['Recued 任务','未完成','已完成','无法确认所有任务，请重新选择。'],
  ja:['Recued のタスク','未完了','完了','すべてのタスクを確認できませんでした。もう一度選択してください。'],
} as const;

// An owner-supplied list is an upper bound on the model's calls. Never
// dispatch from chat history, or use a title or completion flag from it.
function selection(previous:string, expected?:number):string[] {
  if (previous.length>32000) return [];
  const start=previous.indexOf('[');
  const label=previous.slice(0,start).trim().normalize('NFKC').replace(/[.:。]$/u,'');
  // Don't trim away exceptions, opt-outs, or instructions preceding a list.
  if (label && !/^(?:(?:i (?:selected|picked|chose) (?:these |the )?|(?:my )?selected )?(?:recued )?tasks|tareas seleccionadas|所選任務|所选任务|選択したタスク)$/iu.test(label)) return [];
  try {
    const rows:unknown=JSON.parse(previous.slice(start));
    if (!Array.isArray(rows) || rows.length>AUTOMATION_SELECTION_LIMIT
      || expected!==undefined && expected!==rows.length) return [];
    const ids=new Set<string>();
    for (const row of rows) {
      const id=typeof row==='string' ? row : record(row).id;
      if (typeof id!=='string') return [];
      const key=parseQualifiedWorkEntityId(id);
      if (!key || key.kind!=='task' || key.identity!=='local' || key.source_id!==local) return [];
      ids.add(id);
    }
    return ids.size===rows.length ? [...ids] : [];
  } catch { return []; }
}

export function freshLocalTask(result:unknown) {
  const dispatch=record(result), body=record(dispatch.result), row=record(body.entity);
  const freshness=record(body.source_freshness);
  if (dispatch.ok!==true || dispatch.run_failed!==undefined || body.found!==true || record(body.plan).fresh!==true
    || freshness.state!=='local' || freshness.source_id!==local || row.source_id!==local || row.kind!=='task'
    || typeof row.id!=='string' || typeof row.done!=='boolean' || typeof row.title!=='string' || !row.title.trim()) return;
  return {id:row.id,title:row.title,done:row.done};
}

export function selectedTaskStatus(words:string,previous:string|undefined,zone:string) {
  const question=statusQuestion(words);
  if (!question) return;
  const {locale,count}=question;
  const [source,open,done,unverified]=labels[locale];
  // A plain reference may refer to a previous work lookup. Leave that
  // lookup on its existing read path without offering a schedule.
  if (!previous || !/\[\s*(?:\{|["\]])/u.test(previous)) return {unverified};
  const ids=selection(previous,count);
  if (!ids.length) return {unverified,invalid:true as const};
  const batch=(calls:readonly ToolCall[])=>{
    if (calls.length!==ids.length) return;
    const byId=new Map<string,ToolCall>();
    for (const call of calls) {
      const args=call.args;
      if (call.tool!=='work.read' || args?.kind!=='task' || typeof args.id!=='string'
        || Object.keys(args).length!==2 || !ids.includes(args.id)) return;
      byId.set(args.id,call);
    }
    // Preserve the selection order for both the answer and its reusable result.
    if (byId.size===ids.length) return ids.map(id=>byId.get(id)!);
  };
  const answer=(results:readonly {tool_name:string;args:unknown;result?:unknown;ts:number}[])=>{
    if (results.length!==ids.length) return;
    const lines:string[]=[];
    for (const [i,call] of results.entries()) {
      const row=freshLocalTask(call.result);
      if (call.tool_name!=='work.read' || record(call.args).id!==ids[i] || !row || row.id!==ids[i]) return;
      const title=row.title.replace(/\p{Bidi_Control}/gu,'').trim().replace(/\s+/gu,' ').replace(/([\\*_\x60[\]<>])/gu,'\\$1');
      if (!title) return;
      lines.push('• '+(row.done ? done : open)+' — '+title);
    }
    const at=Math.max(...results.map(r=>r.ts));
    const when=new Intl.DateTimeFormat(locale,{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(at);
    return [source+' · '+when+' · '+zone,...lines].join('\n');
  };
  return {batch,answer,unverified};
}
