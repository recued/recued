import type { AutomationReview, AutomationTiming } from '@recued/contracts';
import { e } from '@recued/ui-shared';

/** Display only. No model completion, locale or translated string contributes
 * to the action, record IDs, date, approval or recipient. */
const languages = {'en':'English','zh-Hant':'繁體中文','ja':'日本語','es':'Español'};
export type ReviewLanguage = keyof typeof languages;
export const reviewLanguage = (locale:string):ReviewLanguage => {
  try {
    const tag = new Intl.Locale(locale);
    if (tag.language==='zh' && tag.maximize().script==='Hant') return 'zh-Hant';
    if (tag.language==='ja' || tag.language==='es') return tag.language;
  } catch { /* Unknown browser locale. */ }
  return 'en';
};
const messages = {
  en:{
    recheck:'This draft predates the schedule check. Choose Edit to confirm when it should run.',
    heading:'Review task check',language:'Review language',selected:(n:number)=>n===1?'One selected task':'Just these '+n+' tasks',
    due_week:'Open tasks due this week',open:'All open Recued tasks',once:'Once',daily:'Every day',weekly:'Every week',
    skip:'Skip these dates',until:'Last day included',ongoing:'Until you pause or stop',next:'Next check',
    dst:'Clock changes skip missing times and use the first occurrence of a repeated time.',
    fixed:'Only these tasks. New tasks stay out.',fresh:'The list refreshes each time.',
    atCheck:'Recued reads the latest list at the scheduled time.',week:'Monday through Sunday.',
    private:'Results go to you in Today. No messages or edits. If a task can’t be verified, you’ll see it in Needs you.',
    states:{open:'Open',done:'Done',unknown:'Unverified'},empty:'No matching tasks.',disabled:'Activation is unavailable on this server.',
    earlier:'This review comes from an earlier message. Check the list and time below before approving. Edit or discard it if they’re wrong.',
    check:'Check once',start:'Turn on',history:'Try with past cases',edit:'Edit',discard:'Discard',close:'Close',
  },
  'zh-Hant':{
    recheck:'這份草稿建立時還沒有排程檢查功能。請選取「編輯」並確認執行時間及頻率。',
    heading:'確認任務檢查',language:'顯示語言',selected:(n:number)=>'只檢查這 '+n+' 項任務',
    due_week:'本週到期的未完成任務',open:'Recued 中所有未完成的任務',once:'僅一次',daily:'每天',weekly:'每週',
    skip:'略過以下日期',until:'最後一天（含當日）',ongoing:'直到你暫停或停止',next:'下次檢查',
    dst:'遇到日光節約時間調整，跳過不存在的時刻。若同一時刻出現兩次，只執行第一次。',
    fixed:'只檢查所選任務，不加入新任務。',fresh:'每次檢查都會更新清單。',
    atCheck:'Recued 會在指定時間查看當時的任務清單。',week:'週一至週日。',
    private:'結果只會顯示在你的「今天」中。系統不會傳送訊息或修改任務。無法確認的項目會列在「需要你處理」中。',
    states:{open:'未完成',done:'已完成',unknown:'尚未確認'},empty:'沒有符合條件的任務。',disabled:'此伺服器目前無法啟用檢查。',
    earlier:'這是先前訊息的確認畫面。核准前請先核對下方的清單和時間。如有不符，請編輯或捨棄。',
    check:'只檢查一次',start:'啟用',history:'用過去的案例試算',edit:'編輯',discard:'捨棄',close:'關閉',
  },
  ja:{
    recheck:'この下書きはスケジュール確認機能の導入前に作成されました。「編集」で実行日時と頻度を確認してください。',
    heading:'タスクの確認内容',language:'表示言語',selected:(n:number)=>'選択した'+n+'件のみ',
    due_week:'今週が期限の未完了タスク',open:'Recued のすべての未完了タスク',once:'今回のみ',daily:'毎日',weekly:'毎週',
    skip:'除外する日付',until:'最終日（当日を含む）',ongoing:'一時停止または停止するまで',next:'次回の確認',
    dst:'夏時間の切り替えで存在しない時刻は飛ばし、同じ時刻が2回ある場合は初回のみ確認します。',
    fixed:'選択したタスクだけを確認します。新しいタスクは含めません。',fresh:'毎回、最新の一覧を確認します。',
    atCheck:'指定した時刻に最新のタスク一覧を確認します。',week:'月曜から日曜まで。',
    private:'結果は自分の「今日」にだけ表示されます。メッセージの送信やタスクの編集は行いません。確認できない項目は「要対応」に表示されます。',
    states:{open:'未完了',done:'完了',unknown:'未確認'},empty:'該当するタスクはありません。',disabled:'このサーバーでは有効にできません。',
    earlier:'以前のメッセージから作成した案です。承認する前に、下のリストと時刻を確認してください。違っていたら編集するか破棄してください。',
    check:'一度だけ確認',start:'有効にする',history:'過去の事例で試す',edit:'編集',discard:'破棄',close:'閉じる',
  },
  es:{
    recheck:'Este borrador es anterior a la verificación del horario. Elige Editar para confirmar cuándo y con qué frecuencia se ejecutará.',
    heading:'Revisar la comprobación',language:'Idioma de revisión',selected:(n:number)=>n===1?'Solo la tarea elegida':'Solo estas '+n+' tareas',
    due_week:'Tareas pendientes que vencen esta semana',open:'Todas las tareas pendientes de Recued',once:'Una vez',daily:'Cada día',weekly:'Cada semana',
    skip:'Omitir estas fechas',until:'Último día incluido',ongoing:'Hasta que pauses o detengas la comprobación',next:'Próxima comprobación',
    dst:'Si cambia la hora, se omiten las horas inexistentes. Si una hora se repite, se usa la primera.',
    fixed:'Solo estas tareas. Se excluyen las nuevas.',fresh:'La lista se actualiza cada vez.',
    atCheck:'Recued consulta la lista actualizada a la hora indicada.',week:'De lunes a domingo.',
    private:'Solo tú verás los resultados en Hoy. No se enviarán mensajes ni se editarán tareas. Si falta información, verás un aviso en Necesita tu atención.',
    states:{open:'Pendiente',done:'Hecha',unknown:'Sin verificar'},empty:'No hay tareas que coincidan.',disabled:'Este servidor no permite activar la comprobación.',
    earlier:'Esta propuesta viene de un mensaje anterior. Comprueba la lista y la hora antes de aprobarla. Si algo no coincide, edítala o descártala.',
    check:'Comprobar una vez',start:'Activar',history:'Probar con casos anteriores',edit:'Editar',discard:'Descartar',close:'Cerrar',
  },
};

export const taskListRefresh = (timing:AutomationTiming,lang:ReviewLanguage='en') =>
  timing.kind==='once' ? messages[lang].atCheck : messages[lang].fresh;

export const taskReviewText = (r:AutomationReview,lang:ReviewLanguage) => {
  const m = messages[lang], {scope,timing:t,time_zone:zone}=r.request;
  const when = (at:number)=>new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(at);
  const date = (d:string)=>new Intl.DateTimeFormat(lang,{dateStyle:'full',timeZone:'UTC'}).format(Date.parse(d+'T12:00:00Z'));
  const day = (d:number)=>new Intl.DateTimeFormat(lang,{weekday:'long',timeZone:'UTC'}).format(Date.UTC(2026,0,4+d));
  const title = scope.kind === 'selected' ? m.selected(scope.ids.length) : m[scope.kind];
  const period = t.kind === 'once' ? m.once + ' · ' + date(t.date) : (t.kind === 'daily' ? m.daily : m.weekly + ' · ' + day(t.weekday));
  const limit = t.kind === 'once' ? '' : ' · ' + (t.through ? m.until + ' · ' + date(t.through) : m.ongoing);
  const skips=t.kind!=='once' && t.skip_dates?.length ? '<p>'+m.skip+' · '+e(t.skip_dates.map(date).join(' · '))+'</p>' : '';
  const body = '<label class="check-field">'+m.language+'<select name="language">'+Object.entries(languages)
    .map(([key,label])=>'<option lang="'+key+'" value="'+key+'"'+(key===lang?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'
    + '<strong>'+e(title)+'</strong><p>'+e(period+' · '+t.time+' · '+zone+limit)+'</p><p>'+m.next+' · '+e(when(r.next_at))+'</p>'
    + skips + (t.kind!=='once' ? '<p>'+m.dst+'</p>' : '') + '<section><h3>'+e(r.proof.source)+' · '+e(when(r.proof.checked_at))+'</h3>'
    + '<p>'+(scope.kind==='selected'?m.fixed:taskListRefresh(t,lang)+(scope.kind==='due_week'?' '+m.week:''))+'</p>'
    + (r.proof.tasks.length ? '<ul>'+r.proof.tasks.map(row=>'<li><bdi>'+e(row.title)+'</bdi> · <strong>'+m.states[row.status]+'</strong>'
      + (r.proof.completion === 'recued' ? '' : ' · ' + e(when(row.checked_at))) + '</li>').join('')+'</ul>'
      : '<p>'+m.empty+'</p>') + '</section><p>'+m.private+'</p>';
  return {m,body};
};
