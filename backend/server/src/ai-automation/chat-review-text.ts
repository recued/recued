import type { AutomationTimeChoice, AutomationTiming } from '@recued/contracts';
import type { ChatProposal } from './chat-proposal.js';
import { chatReviewLanguage, reviewWords, type ChatReviewLanguage } from './chat-review-language.js';

export const replyWatchQuestion = 'Check Mail for a reply watch on this conversation. Nothing new was started. If there isn’t a watch, would you like a private reminder or an unsent draft for review?';

// Dates and times are already resolved. Do not parse a date, move it to
// the reader's clock or fill in gaps in an incomplete schedule for display.
const weekdays={
  en:['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
  es:['lunes','martes','miércoles','jueves','viernes','sábado','domingo'],
  ja:['月曜日','火曜日','水曜日','木曜日','金曜日','土曜日','日曜日'],
  zh:['一','二','三','四','五','六','日'],
};

function schedule(t:AutomationTimeChoice|undefined,lang:ChatReviewLanguage,zone?:string):string {
  if (!t) return '';
  const say=reviewWords(lang);
  const day=t.weekday && weekdays[lang][t.weekday-1];
  const date=t.date;
  const frequency=t.kind==='weekly' ? (day ? say('Every '+day,'Cada '+day,'毎週'+day,'每週'+day)
    : say('Weekly','Cada semana','毎週','每週')) : t.kind==='daily' ? say('Daily','Cada día','毎日','每天')
    : t.kind==='once' ? (date ? say('Once on '+date,'Una vez el '+date,'1回のみ '+date,'僅一次 '+date)
      : say('Once','Una vez','今回のみ','僅一次')) : '';
  const parts=[
    frequency,
    t.time && (frequency ? say('at ','a las ','','') : say('Time · ','Hora · ','時刻 · ','時間 · '))+t.time,
    t.through && say('through '+t.through+' inclusive','hasta el '+t.through+' inclusive',
      t.through+'まで（当日を含む）','至 '+t.through+'（含當日）'),
    t.choose_dates && say('with dates to skip still to choose','faltan las fechas que quieres omitir',
      '除外する日付は未選択','請選擇要略過的日期'),
    zone && '('+zone+')',
  ].filter(Boolean);
  return parts.length ? parts.join(' ')+say('. ','. ','。','。') : '';
}

export function proposedTime(timing?:AutomationTiming,zone?:string):string {
  return schedule(timing,'en',zone);
}

export function proposalReviewText(p:ChatProposal,connectedTasks=false,reviewZone?:string,meetingTitle?:string,owner?:string):string {
  const lang=chatReviewLanguage(owner);
  const say=reviewWords(lang);
  const confirm=say('Nothing will run until you confirm.','No se ejecutará nada hasta que confirmes.',
    '確認するまで実行されません。','確認前不會執行。');
  const unsent=say('Nothing has been sent or scheduled.','No se ha enviado ni programado nada.',
    '送信も予約もしていません。','尚未寄出或排程。');
  const idle=say('Nothing has started.','Nada se ha puesto en marcha.','まだ開始していません。','尚未啟動。');
  const limit=p.invoice_limit;
  if (limit?.kind==='new_overdue')
    return say('Review only invoices that become overdue through '+limit.through+'. You choose whether to prepare reminders. Each email needs separate approval. ',
      'Revisa solo las facturas que pasen a estar vencidas hasta el '+limit.through+' inclusive. Tú decides si preparar recordatorios. Cada correo requiere tu aprobación por separado. ',
      limit.through+'までに新たに支払期限を過ぎる請求書だけが対象です。督促の準備は任意です。送信には1通ずつ承認が必要です。',
      '僅檢查截至 '+limit.through+' 當日新增的逾期發票。是否準備提醒由你決定，每封郵件都需要個別核准。')+idle;
  if (limit?.kind==='daily_until')
    return (limit.time ? say('Review a private daily check at '+limit.time+'. ',
      'Revisa la comprobación privada diaria a las '+limit.time+'. ',
      '毎日'+limit.time+'の非公開チェックをご確認ください。','請確認每天 '+limit.time+' 的私人檢查。')
      : say('What time should I check each day? Choose it in review. ','¿A qué hora? Elígela en la revisión. ',
        '毎日何時に確認しますか？確認画面で選んでください。','每天幾點檢查？請在確認畫面選擇。'))+
      say('Stop after '+limit.through+' even if the invoice is unpaid. ',
        'El último día será el '+limit.through+' aunque siga sin pagar. ',
        '未払いでも'+limit.through+'を最後に終了します。','即使仍未付款，最後一次檢查也是 '+limit.through+'。')+idle;
  if (limit?.kind==='unpaid' && p.timing?.kind==='daily') {
    const time=p.timing.time, days=limit.alert_after_days;
    return say('Review a private daily check at '+time+'. Flag the invoice after '+days+' days if still unpaid. Keep checking until paid. No customer email or active schedule.',
      'Revisa la comprobación privada diaria a las '+time+'. Si sigue sin pagar en '+days+' días, recibirás un aviso. La comprobación continuará hasta el pago. No hay correos al cliente ni programación activa.',
      '毎日'+time+'の非公開チェックをご確認ください。'+days+'日後も未払いならお知らせし、支払いまで確認を続けます。顧客へのメール送信も定期実行も始まっていません。',
      '請確認每天 '+time+' 的私人檢查。若 '+days+' 天後仍未付款，會提醒你並持續檢查至付款為止。未寄信給客戶，也未啟用排程。');
  }
  if (p.reminders) {
    const r=p.reminders;
    const count=r.include==='future' ? undefined : r.count;
    const selected=count===1 ? say('the invoice you choose','la factura que elijas','選んだ請求書1件','你選的 1 張發票')
      : count ? say('the '+count+' invoices you choose','las '+count+' facturas que elijas','選んだ請求書'+count+'件','你選的 '+count+' 張發票')
      : say('the invoices you choose','las facturas que elijas','選んだ請求書','你選的發票');
    const which=r.include==='future' ? say('only invoices that become overdue after you start. Already overdue invoices stay out',
      'solo las facturas que pasen a estar vencidas tras el inicio. Las ya vencidas quedan fuera',
      '開始後に新たに期限を過ぎる請求書のみ（すでに期限切れの請求書を除く）','僅啟動後才逾期的發票，不含已逾期的發票')
      : r.include==='both' ? selected+say(' and invoices that become overdue after you start',
        ' y las que pasen a estar vencidas tras el inicio','と開始後に新たに期限を過ぎる請求書','及啟動後才逾期的發票')
      : say('only '+selected,'solo '+selected,selected+'のみ','僅'+selected);
    return say('Review reminders for '+which+'. Choose a mailbox and a last day. Every email needs your approval. ',
      'Revisa los recordatorios para '+which+'. Elige un buzón y el último día. Cada correo necesita tu aprobación. ',
      '督促の対象は'+which+'です。送信元と最終日を選んでください。送信には1通ずつ承認が必要です。',
      '請確認提醒範圍為'+which+'。請選擇寄件信箱和最後一天，每封郵件都需要你核准。')+idle;
  }
  const when=schedule(p.incomplete ?? p.timing,lang,reviewZone);
  if (connectedTasks && p.scope==='selected')
    return when+say('Choose the account, list and tasks to check. ','Elige la cuenta, la lista y las tareas que quieres comprobar. ',
      '確認するアカウント、リスト、タスクを選んでください。','請選擇要檢查的帳戶、清單和任務。')+confirm;
  switch (p.scope) {
    case 'protection': return say('Review which bookings to keep outside this time. Existing appointments stay in place. ',
      'Revisa qué reservas quieres evitar en esta franja. Las citas existentes se mantienen. ',
      'この時間帯に受け付けない予約を確認してください。既存の予定はそのままです。',
      '請確認這段時間不開放哪些預約。現有的行程會保留。')+confirm;
    case 'meeting': {
      const selected = meetingTitle ? say('You selected “'+meetingTitle+'”. ','Has seleccionado “'+meetingTitle+'”. Comprueba que sea la reunión correcta. ',
        '選択した予定は“'+meetingTitle+'”です。','你選了“'+meetingTitle+'”。') : '';
      const m=p.minutes;
      const delay = m===0 ? say('when this meeting ends','al terminar esta reunión','会議の終了時','會議結束時')
        : m===undefined ? say('after this meeting','después de esta reunión','会議の後','會議結束後')
        : say(m+(m===1?' minute':' minutes')+' after this meeting ends',m+(m===1?' minuto':' minutos')+' después de que termine esta reunión',
          '会議の終了から'+m+'分後','會議結束 '+m+' 分鐘後');
      return selected+say('Review a private check for commitments in the notes '+delay+'. ',
        'Revisa la propuesta de buscar en privado posibles compromisos en las notas '+delay+'. ',
        delay+'にメモから約束を探す非公開チェックです。対象の会議を確認してください。',
        '請確認會議場次。這項私人檢查會在'+delay+'從筆記中找出可能的承諾。')+confirm;
    }
    case 'draft_on_no_reply':
      if (p.existingOnly) return say(replyWatchQuestion,
        'Comprueba en Correo si ya hay un seguimiento de respuestas en este hilo. No se ha iniciado nada. Si no lo hay, ¿quieres un recordatorio privado o un borrador sin enviar?',
        'メールでこのスレッドの返信待ち設定を確認してください。新しい設定はありません。未設定なら、非公開のリマインダーと未送信の下書きのどちらにしますか？',
        '請在郵件中查看這個對話是否已在追蹤回覆。沒有啟動新的追蹤。如果沒有，你想要私人提醒還是未寄出的草稿？');
      return when+say('Review a draft only if the recipient has not replied. Choose one person and verify the deadline. ',
        'Se propone preparar un borrador solo si no hay respuesta. Elige un destinatario y confirma el plazo. ',
        '返信がない場合だけ下書きを作成する提案です。宛先を1人選び、期限を確認してください。',
        '只有在收件人尚未回覆時才準備草稿。請選擇一位收件人並確認期限。')+unsent;
    case 'ask':
      return when+say('Should I check the same tasks each time or refresh the list of open or due tasks? ',
        '¿Compruebo siempre las mismas tareas o actualizo la lista de pendientes o de tareas con vencimiento? ',
        '毎回同じタスクを確認しますか？それとも未完了や期限付きのタスクを毎回取得しますか？',
        '每次都檢查相同的任務，還是更新未完成或到期的任務清單？')+confirm;
    case 'saved_once':
      return say('Choose your weekly task report and check the date for one extra run at its saved time. Nothing has been scheduled.',
        'Elige el informe semanal de tareas y confirma la fecha para una sola ejecución extra a la hora guardada. No se ha programado nada.',
        '週次タスクレポートを選び、保存済みの時刻にもう一度だけ実行する日付を確認してください。まだ予約していません。',
        '請選擇每週任務報告，並確認要在哪一天按原定時間額外執行一次。尚未排程。');
    case 'invoice_once':
      return say('Choose the invoice and sending mailbox. You’ll see the current balance and exact email before deciding whether to send it once. Nothing has been sent.',
        'Elige la factura y el buzón de envío. Verás el saldo actual y el correo exacto antes de decidir si enviarlo una vez. No se ha enviado nada.',
        '請求書と送信元を選んでください。現在の残高とメールの全文を確認してから、1回だけ送るかどうかを決められます。まだ送信していません。',
        '請選擇發票和寄件信箱。你可以先查看目前餘額和完整郵件，再決定是否寄出一次。尚未寄出。');
    case 'invoice_overdue_once':
      return say('Choose a mailbox to check all overdue invoices in Invoice Book. You’ll see which ones were left out and can review each email separately. ',
        'Elige un buzón para revisar todas las facturas vencidas de Invoice Book. Verás cuáles quedaron fuera y podrás revisar cada correo por separado. ',
        '送信元を選んで Invoice Book の期限切れ請求書をすべて確認してください。除外された請求書が表示され、メールは1通ずつ確認できます。',
        '請選擇信箱，檢查 Invoice Book 的所有逾期發票。你會看到哪些發票被排除，並可逐封確認郵件。')+unsent;
    case 'project':
      return say('Review a check for newly overdue tasks in one project. ',
        'Revisa el aviso solo para las tareas de un proyecto que pasen a estar vencidas. ',
        '1つのプロジェクトで新たに期限を過ぎたタスクだけを確認する提案です。',
        '請確認是否只檢查一個專案中新增的逾期任務。')+confirm;
    default: {
      const what = {
        selected:say('the same selected tasks','solo las mismas tareas seleccionadas','最初に選んだタスクのみ','只檢查原先選取的任務'),
        open:(p.timing ?? p.incomplete)?.kind==='once'
          ? say('all Recued tasks open at that time','todas las tareas pendientes de Recued en ese momento','その時点の Recued のすべての未完了タスク','列出當時 Recued 中所有未完成的任務')
          : say('all open Recued tasks at each check','todas las tareas pendientes de Recued en cada comprobación','毎回取得する Recued のすべての未完了タスク','每次都重新列出 Recued 中所有未完成的任務'),
        due_week:say('tasks due that week, Monday to Sunday','las tareas pendientes que vencen esa semana, de lunes a domingo','その週の月曜から日曜が期限の未完了タスク','只檢查當週到期的未完成任務（週一至週日）'),
        commitments:say('commitments','los compromisos','約束','檢查承諾事項'),
        invoices:say('overdue invoices','las facturas vencidas','支払期限を過ぎた請求書','檢查逾期發票'),
      }[p.scope];
      const skipped=p.timing && p.timing.kind!=='once' ? p.timing.skip_dates : p.incomplete?.skip_dates;
      const skip=skipped?.length ? say('Skip ','Omitir ','除外日 ','略過 ')+skipped.join(', ')+say('. ','. ','。','。') : '';
      return say('Review a check of '+what+'. ','Revisa si quieres comprobar '+what+'. ',
        '確認対象は'+what+'です。','請確認是否'+what+'。')+when+skip+confirm;
    }
  }
}
