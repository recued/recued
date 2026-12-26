import { addDays, parseCalendarDate } from '@recued/contracts';
import { choiceLanguage } from './owner-choice.js';

// These checks can only withhold a proposal. They never select a tool,
// infer a date, choose an account or grant access. Keep the question short
// enough to use as the fallback if a model calls a withheld tool anyway.
const askTime = 'Which date (month and day), time (AM or PM) and time zone should I use?';
const askList = 'Which tasks should I check, and should I keep the same selection or refresh the list each time?';
const askInvoice = 'Which invoices do you mean? Would you like a private report, a draft for review or a reminder for each customer?';
const askMail = 'Would you like a private reminder, an unsent draft for review or a message to send?';
const askMeeting = 'Do you want to protect this time from new bookings or check the meeting notes for commitments?';

// Words outside any quotation that send Chat to look at something: a link
// or a site, the owner's browser, mailbox, calendar or files, or a page,
// message or list to open, search or go through. A verb counts only with
// an object, so "is it normal to check email" stays a question. Such an ask
// needs its tools: its quoted phrase names what to look at, not a text to
// discuss. Full20's task G ("…tagged "love", and who said each of them?")
// was made text-only, and a quoted subject to summarize could not be searched.
const outsideQuotes=/“[^”]+”|"[^"]+"|«[^»]+»|「[^」]+」|『[^』]+』/gu;
const lookWords=new RegExp([
  String.raw`\bhttps?://|\bwww\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|edu|gov|info)\b`,
  String.raw`\b(?:in|on|from) (?:my|the) (?:browser|inbox|mailbox|e-?mails?|calendar|drive|files|folders?|computer|crm)\b`,
  String.raw`\b(?:go(?:ing)? (?:through|to)|open|visit|browse|search(?: for)?|look (?:up|for)|find|check|scrape|download) (?:the|my|this|that|these|those|its|their|every|all|each)\b`,
].join('|'),'u');
export function asksToLook(owner:string) {
  return lookWords.test(owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').replace(outsideQuotes,'…'));
}

// Words that put something on the owner's calendar. The calendar tool
// repeats an event every other week, which no private check can, and its
// approval shows the owner every date and hour. So those two rules leave
// such an ask to it: "I work nights every other week, add the shifts to my
// calendar" got "What should I check?" and no calendar tool (2026-12-23).
// A reminder to add something is still a reminder.
const near=String.raw`(?:[^.!?\n]|\.(?=\d)){0,160}?`;
const calendarAdd=new RegExp([
  String.raw`\b(?:add|put|save|enter|import|create|schedule|set up|block|insert|copy)\b${near}\b(?:calendar|timetable|class(?:es)?|lessons?|lectures?|shifts?|rota|roster|(?:working|office) hours)\b`,
  String.raw`\b(?:a[nñ]ade|agrega|pon|mete|guarda|crea|importa|apunta)\b${near}\b(?:calendario|agenda|horario|clases?|turnos?)\b`,
  String.raw`\b(?:ajoute|mets|enregistre|importe|crée)\b${near}\b(?:calendrier|agenda|cours|emploi du temps)\b`,
  String.raw`\b(?:trag|füge?|setze?|importiere?|speichere?)\b${near}(?:kalender|stundenplan)`,
  String.raw`(?:加|放|导入|匯入|新增|存)${near}(?:日历|日曆|行事曆)|(?:日历|日曆|行事曆)${near}(?:加|放|导入|匯入|新增|存)`,
  String.raw`(?:カレンダー|予定表)${near}(?:追加|入れ|登録|作成)`,
].join('|'),'u');
const reminderAsk=/\b(?:remind(?:er)?s?|alert me|notify me|tell me|let me know|recu[eé]rda(?:me)?|av[ií]same|rappelle|erinner\w*)\b|提醒|通知|リマインド|知らせ/u;
export function asksForCalendarEvents(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/[^\S\n]+/gu,' ').replace(outsideQuotes,'…');
  return calendarAdd.test(words) && !reminderAsk.test(words);
}

// So many minutes or hours before something is an alert of the event it
// is before, which says what and when: "remind me 15 minutes before each
// of my maths classes" got "What should it say, and when should it
// appear?" (2026-12-24). A day before may be a deadline's, and is asked.
const eventAlert=new RegExp([
  String.raw`\b(?:minutes?|mins?|hours?|hrs?) (?:before|ahead of|prior to)\b`,
  String.raw`\b(?:minutos?|horas?) antes de`,
  String.raw`前\s*(?:\d+|[一两兩二三四五六十半]+)\s*(?:个|個)?(?:分钟|分鐘|小时|小時)|提前\s*(?:\d+|[一两兩二三四五六十半]+)\s*(?:个|個)?(?:分钟|分鐘|小时|小時)`,
  String.raw`(?:\d+|[一二三四五六十半]+)\s*(?:分|時間)前`,
].join('|'),'u');
const remindsOwner=/\b(?:remind me|remind us|recu[eé]rdame)\b|提醒我|リマインドして/u;
export function asksForEventAlert(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').replace(outsideQuotes,'…');
  return remindsOwner.test(words) && eventAlert.test(words);
}

// A short handoff can mix an English mail term with the owner's
// language. Phrase the same choices without inferring any recipient.
function mailChoices(text:string) {
  if (/[ぁ-んァ-ヶ]/u.test(text)) return 'ご希望は、自分だけへの通知、送信しない下書きの確認、送信前に承認するメールのどれですか？';
  if (/[處处]理|跟[進进]|交[給给]你|[這这]封|[沒没]回|[幫帮]我/u.test(text))
    return /处|进|给|这|没|帮/u.test(text)
      ? '你想要私人提醒、先看一封未发送的草稿，还是准备一封等你确认后再发的邮件？'
      : '你想要私人提醒、先看一封還沒寄出的草稿，還是準備一封等你確認後再寄的信？';
  if (/\b(?:enc[aá]rgate|oc[uú]pate|hazte cargo|dales? seguimiento|contesta|responde|respuesta|correo|mensaje)\b/u.test(text))
    return '¿Quieres un recordatorio privado, un borrador sin enviar para revisar o un mensaje para enviar tras tu aprobación?';
  return askMail;
}

// "Now" in a deferral is a veto on the immediate report.
export function defersReport(owner:string) {
  return /^(?:not (?:right )?now|(?:i|we) (?:do not|don['’]t) need (?:this|that|it) (?:right )?now|(?:do not|don['’]t) (?:check|run|show) (?:it )?now|ahora no|no (?:lo )?necesito ahora|現在不用|现在不用|今は不要)(?:[.,!。！、，]|$)/iu.test(owner.trim());
}

// A transition needs project history. A scheduled snapshot of open tasks
// cannot distinguish an old overdue task from one that just crossed its
// deadline. Use this only to exclude incompatible reviews.
export function overdueTransition(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
  if (/只(?:要|看|收到)新的?\s*(?:overdue alerts?|逾期(?:通知|提醒))/u.test(words) &&
      /(?:已經?|原先).{0,12}逾期.{0,10}(?:不用|不算|排除)/u.test(words)) return true;
  if (!/\b(?:tasks?|projects?|tareas?|proyectos?)\b|タスク|任務|任务|專案|项目/u.test(words))return false;
  // A delay can mean many things. Require a direct request for new
  // task delays and a separate exclusion of already overdue work.
  const [request,limit,extra]=words.trim().replace(/[.!]$/u,'').split(/[.;,] /u);
  // “Se pase de plazo” names a deadline crossing. A request to
  // prevent it or a separate scheduled report needs a different choice.
  if (extra===undefined && request &&
      /^(?:por favor )?(?:av[ií]same|notif[ií]came|al[eé]rtame) (?:cuando|en cuanto|si) (?:(?:una|alguna|cualquier|la|las|mis) )?tareas?(?: (?:de|del|en) [\p{L}\p{N} '«»-]{1,70})? se pas[ae]n? de plazo(?: a partir de ahora| desde ahora)?$/u.test(request) &&
      !/\b(?:antes|no|cada|diari[oa]s?|semanal|a las|y|o)\b/u.test(request) &&
      (!limit || /^(?:omite|excluye|ignora) las (?:tareas )?que ya est[aá]n (?:atrasadas|vencidas)$/u.test(limit))) return true;
  if (extra===undefined && request && limit &&
      !/\b(?:cada|diari[oa]s?|semanal(?:es)?|a las|y|o|tambi[eé]n|excepto|para|enviar|manda|sin|no)\b/u.test(request) &&
      /^(?:quiero|necesito|dame) (?:solo )?(?:alertas?|alerts?|avisos?) (?:de|por|sobre) nuevos retrasos (?:en|de) (?:las |mis )?tareas(?: (?:de|del|en) [\p{L}\p{N} '-]{1,70})?$/u.test(request) &&
      /^(?:el backlog vencido d[eé]jalo fuera|(?:excluye|sin|no incluyas) (?:el backlog vencido|las (?:tareas )?ya vencidas))$/u.test(limit))return true;
  if (!/\b(?:when(?:ever)?|as soon as|tell me|notify|alert|watch|let me know|av[ií]same|cuando|alerta)\b|通知|提醒|告訴我|告诉我|知らせ|教えて|たら/u.test(words))return false;
  return /\b(?:becom(?:e|es|ing)|go(?:es)?|turns?|newly) (?:overdue|late)\b|\b(?:cross(?:es)?|go(?:es)? past) (?:its |their |the )?(?:deadline|due (?:time|date))\b/u.test(words)
    || /\b(?:se ven(?:za|zan|ce|cen)|pas[ae]n? a (?:estar vencidas?|overdue))\b/u.test(words)
    || /(?:剛|刚|新|變成|变成)\s*(?:逾期|過期|过期|overdue\b)|期限を(?:過ぎ|超え)/u.test(words)
    || /(?:これから|今後|新しく|新たに)[^。！？、]{0,40}(?:期限切れ|overdue)\s*にな/u.test(words);
}

// An alert after a delay and a date that ends a watch are independent
// choices in the review. A delay by itself is never evidence of a cutoff.
export function paymentAlert(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
  return /\buntil\b.{0,45}\bpaid\b/u.test(words)
    && /\b(?:tell|alert|notify|flag|warn|let me know)\b.{0,80}\bafter\b.{0,24}\b(?:days?|weeks?|months?)\b/u.test(words);
}

// A bare weekday is not a clock. Keep the draft available for choosing
// the recipient and deadline. Relative corrections can refer to a clock
// already supplied by the owner.
export function dayWithoutClock(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
  return /\b(?:by|before|on|until) (?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b/u.test(words)
    && !/\b(?:noon|midnight|midday|earlier|later|same time|usual time|as before|unchanged)\b/u.test(words)
    && !/\b(?:at|by|before|after) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\b\d{1,2}(?::\d\d|\s*[ap]\.?m\b)/u.test(words);
}

// If Chat returned only text, ask for both missing choices. Use the
// owner's day as written. Never infer a person from a selected email.
export function replyDraftQuestion(owner:string) {
  const text=owner.normalize('NFKC').trim().replace(/\s+/gu,' ').replace(/[.!]$/u,'');
  const clauses=/^if /iu.test(text) ? text.slice(3).split(/, ?/u).reverse() : text.split(/,? if /iu);
  if (clauses.length!==2) return;
  const [request,condition]=clauses;
  if (!/^(?:please )?draft (?:an? )?(?:unsent )?(?:reply|note|message|email|reminder|follow[ -]?up)$/iu.test(request)) return;
  const parts=condition.split(/ by /iu);
  if (parts.length!==2 || !/^(?:(?:no ?one|nobody) (?:replies|responds|answers)|(?:there is |there['’]s )?no (?:reply|response)|they (?:haven['’]t|have not) (?:answered|replied|responded))$/iu.test(parts[0])) return;
  if (!/^(?:(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tomorrow)$/iu.test(parts[1])) return;
  const day=parts[1].toLowerCase()==='tomorrow' ? 'tomorrow' : 'on '+parts[1];
  return 'Whose reply should I check for, and at what time '+day+'? Nothing has been drafted or scheduled.';
}

// The word "open" can describe an unresolved choice. Do not treat that
// wording as permission to check the entire list, even in a draft.
export function pendingMembership(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
  if(!/\b(?:tasks?|tareas?|task list|(?:a|one|weekly|daily) check)\b|タスク|任務|任务/u.test(words))return false;
  return /\bleave (?:the |my )?(?:list|scope) choice\b/u.test(words)
    || /\b(?:leave (?:the |my )?choice|(?:let me|need to|ask me to|i['’]ll) (?:choose|decide|pick)|ask (?:me )?(?:which|what|whether)|(?:undecided|haven['’]t decided) between)\b.{0,58}\b(?:tasks?|list|ones|open|scope|include|fresh|selection|picks|fixed)\b/u.test(words)
    || /\b(?:d[eé]jame (?:elegir|decidir)|preg[uú]ntame (?:cu[aá]les|qu[eé]))\b|(?:讓我|让我)(?:決定|决定|選擇|选择)|(?:自分で選びたい|どれか聞いて)/u.test(words);
}

// A list choice alone can keep the pending schedule. A question, an
// additional filter, a clock edit or a request for a report now cannot.
export function dueWeekListAnswer(owner:string) {
  const reply=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ')
    .replace(/[.!。]+$/u,'').replace(/^(?:please|por favor),? |,? (?:please|por favor)$/gu,'');
  const list=reply.replace(/^(?:no,? )?(?:(?:use|choose|check|include|select) )?(?:a (?:fresh|new) list of )?/u,'')
    .replace(/,? (?:with |at )?(?:the )?same (?:day and )?time$/u,'');
  return /^(?:(?:all |the |my )?(?:open )?tasks|those|the ones)(?: that are)? due (?:(?:(?:in|during) )?(?:this|that|the current) (?:calendar )?week|(?:in )?the week of each check)$/u.test(list)
    || /^(?:las )?(?:tareas )?que vencen (?:en )?(?:esta|esa) semana$/u.test(reply)
    || /^(?:今週|その週)(?:が|に|の)期限のタスク$|^(?:本|當|当|這|这|該|该)[週周]到期的(?:任務|任务)$/u.test(reply);
}

// Only match a complete answer to a pending list choice. A subset,
// another condition or a separate request to look now needs its own review.
export function openListAnswer(owner:string) {
  const reply=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')
    .replace(/[.!。]+$/u,'').replace(/^(?:please|por favor),? |,? (?:please|por favor)$/gu,'');
  const list=reply.replace(/^(?:use|include) /u,'')
    .replace(/ (?:at (?:run ?time|that (?:point|time))|when (?:the check (?:runs|happens)|it runs|you (?:check|run it)))$/u,'');
  return /^(?:all )?(?:(?:the|my) )?(?:(?:current|currently|still|then) )?open (?:ones|tasks)$/u.test(list)
    || /^(?:(?:whatever|everything that)(?: is|['’]s)|(?:the ones|those) (?:that are|that remain)) (?:still )?open$/u.test(list)
    || /^(?:todas )?las (?:tareas )?que (?:est[eé]n|sigan) abiertas(?: en ese momento)?$/u.test(reply)
    || /^(?:到時|到时|當時|当时)(?:還沒|还没|未)完成的(?:任務|任务)?$|^その時点で未完了の(?:もの|タスク)$/u.test(reply);
}

// Only a screen label next to a display verb is transparent here. Keep
// every other quotation intact, including task titles and examples.
function displayWords(words:string) {
  return words.replace(/「今日」(?=(?:に|へ)(?:表示|出し|載せ))/gu,'今日')
    .replace(/在「今天」(?=列出|顯示|显示)/gu,'在今天');
}

// Ignore a separate delivery veto only when reading the list and
// schedule. Keep it in the verbatim instruction. "No daily check" or
// "do not check on Friday" still apply to the schedule itself.
function taskWordsForSchedule(value:string) {
  const veto=/^(?:please )?(?:(?:no |(?:do not|don['’]t|never) send (?:me |us )?(?:any )?)(?:(?:slack|text|direct) )?(?:e-?mails?|notifications?|messages?|texts?|alerts?)|(?:do not|don['’]t|never) (?:e-?mail|text|notify) (?:me|us)|sin (?:correos?|avisos?)|不要(?:寄信|發郵件))$/u;
  const words=displayWords(frequencyWords(value).toLowerCase()).trim()
    .replace(/(^|[.!?;,。])\s*([^.!?;,。]+)(?=[.!?;,。]|$)/gu,(part,separator,clause)=>
      veto.test(clause.trim()) ? separator : part);
  // An “or” between two list choices leaves the schedule in force.
  if (!pendingMembership(words)) return words;
  const list=/\b(?:fixed|selected|same|fresh|refreshed|current|open|updated)\b/u;
  return words.replace(/\b(\w+) or (\w+)\b/gu,(part,a,b)=>list.test(a) && list.test(b) ? a+' / '+b : part);
}

// A fixed list restricts what Chat can offer. Only the owner can
// identify individual tasks in the picker, including after a restart.
export function fixedTaskSelection(owner:string) {
  const text=taskWordsForSchedule(owner).replace(/“[^”]*”|"[^"]*"|«[^»]*»|「[^」]*」|『[^』]*』/gu,'…');
  if (/\b(?:(?:not|instead of|rather than) (?:just |only )?(?:my |the )?(?:selected|these|those)|no solo|en vez de|en lugar de)\b|不要只|而不是|ではなく|に限らず|(?:件|タスク)から.{0,60}(?:全部|すべて|all open)/u.test(text)) return false;
  return /\b(?:(?:selected|chosen|picked|marked|checked|fixed)(?: (?:open|recued))? (?:tasks?|items?|ones|list)|(?:tasks?|ones|items?) (?:that )?(?:i|we)(?: have|['’]ve)? (?:selected|picked|marked|chosen|checked)|(?:these|those) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|same) (?:open )?(?:tasks?|items?)|(?:only|just|check|review) (?:these|those) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten))\b/u.test(text)
    || /\b(?:(?:estas|esas) (?:\d+|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) tareas|tareas? (?:seleccionadas?|marcadas?|elegidas?|que (?:marqu[eé]|eleg[ií]))|(?:solo |las )?(?:dos |tres )?(?:marcadas|seleccionadas|elegidas))\b/u.test(text)
    || /(?:勾選|勾選了|選取|選中|選好|只查選|我勾)(?:的)?(?:這|那)?(?:幾|[一二兩三四五六七八九\d]+)?(?:個|件|項|工作|任務)|(?:選択した|選んだ|指定した|チェックした)(?:\d+件|タスク|項目)/u.test(text);
}

// A list of everything still pending can include tasks without a date.
// Match the entire request so a filter after “pendiente” or a project
// named before it cannot silently widen the list.
function pendingListEs(words:string) {
  const request=/(?:^|,? )(?:dame|mu[eé]strame|quiero) (?:una (?:sola )?lista|un snapshot) de (?:todo lo que (?:siga|est[eé]|quede) pendiente|todas (?:las |mis )?tareas (?:abiertas|pendientes))(?:,? (?:incluso sin fecha|tambi[eé]n las que no tengan fecha))?[.!]?$/u.exec(words);
  if (!request) return;
  if (!request.index) return {dated:false as const};
  const prefix=/^(?:(?:el|este|para (?:mi|el) (?:descanso|almuerzo) del) )?([\p{L}]+) (\d{1,2}) a las? (\d{1,2}:\d{2})$/u.exec(words.slice(0,request.index));
  const label=prefix?.[1]?.matchAll(weekdayLabels).next().value;
  if (prefix && label?.[2]) return {dated:true as const,weekday:weekdayNumber(label),day:Number(prefix[2]),time:clockOnly(prefix[3]!)};
}

// An inclusive list can grow between checks. "All the open tasks from
// these five" and "not all open tasks" don't rule out a fixed selection.
export function entireOpenList(owner:string) {
  // Set aside "only" when it bounds the check itself. Keep a second
  // restriction, a due-day filter, or a request limited to a given list.
  // The time parser and the check of the verbatim instruction still see
  // the complete original request.
  const words=taskWordsForSchedule(owner)
    .replace(/^(?:on )?(?:(?:this|next) )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight) only(?=[,.:;!])/u,'')
    .replace(/\b(?:once only|only once|solo una vez)\b(?=[,.:;!]|$)|(?:今回|一度)だけ/gu,'');
  if (pendingListEs(words)) return true;
  if (/["“”«»「」『』]|\b(?:not|no|except|excluding|only|of these|from (?:these|this|the)|among|selected|fixed|rather than|instead of|unless|excepto|salvo|solo|seleccionadas)\b|不要|除外|だけ|以外/u.test(words)) return false;
  // "All unfinished work" can still be restricted to a named group.
  // Do not promote a subset, a project or a worksheet to the full list.
  if (/這些|这些|這幾|这几|其中|選取|选中|勾選|勾选|專案|项目|清單中|清单中|不是|並非|并非|選択|この中|これら|プロジェクト|リスト内/u.test(words)) return false;
  if (/\b(?:projects?|proyectos?|picked|chosen|subsets?|from (?:my|our|those)|within|belonging to)\b/u.test(words)) return false;
  return /\b(?:(?:all (?:of )?|(?:full|whole|entire|complete) (?:current )?list of )(?:(?:my|the|our) )?(?:(?:then|still|currently)[ -])?open (?:recued )?tasks|every open (?:recued )?task|(?:full|whole|entire|complete) open (?:recued )?task list)\b/u.test(words)
    || /\btodas (?:las |mis )?tareas (?:abiertas|pendientes)\b/u.test(words)
    || /\b(?:todas (?:las |mis )open tasks|toda (?:la|mi) lista de pendientes)\b(?! (?:de|del|en (?:la|el)|para|que|con|from|in|for|with)\b)/u.test(words)
    || (!/只|限定|除|僅|仅|從|从|到期|清[單单]|名[單单]|不|別|别|翻[譯译]|特定|部分/u.test(words)
      && /(?:完整|所有|全部)的?\s*open tasks(?:,?\s*[沒没]有?(?:日期|期限)也[要算])?[。.!]?$/u.test(words))
    || /(?:所有|全部)(?:的)?(?:未完成|待辦|待办|(?:還沒|还没|尚未)(?:完成|做完))(?:的)?(?:任務|任务|工作(?!表|日|簿|單|单|流))/u.test(words)
    // 事 alone can mean an item on the list or begin a different noun.
    // Require a list request ending there or followed only by a preview.
    || (!/只|限定|除|僅|仅|清[單单]|名[單单]|從|从|篩選|筛选|到期/u.test(words)
      && /(?:列出|顯示|显示)(?:所有|全部)的?(?:未完成|(?:還沒|还没|尚未)(?:完成|做完))的事(?:[,.。]\s*我?先看\s*(?:preview|預覽|预览|方案)\s*(?:再決定|再决定)?)?[.!?。]?$/u.test(words))
    || /(?:すべて|全て)の未完了(?:の)?(?:タスク|作業)|(?:未完了の?|残っている)(?:タスク|作業)を(?:すべて|全て|全部)/u.test(words);
}

// Asking to track a reply does not authorize preparing a new draft.
export function replyWatchInquiry(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
  return /^(?:(?:please|can you|could you|would you) )?(?:keep (?:an eye|tabs) on|watch|track|monitor) (?:this|it|this (?:email|message|thread|conversation)) (?:until|for) [\p{L}\p{M}’' -]{0,60}(?:repl(?:y|ies)|answers?|responds?|gets? back(?: to me)?)[.!?]*$/u.test(words)
    && !/\b(?:draft|send|forward|remind|nudge|email me|and|or)\b/u.test(words);
}

// A normalized date alone loses which number meant the month. An explicit
// month in parentheses can disambiguate a full date. It is a constraint on
// the returned day, never a reason to schedule anything.
const months = new Map<string,number>();
for (const locale of ['en','es','ja','zh']) {
  const format=new Intl.DateTimeFormat(locale,{month:'long',timeZone:'UTC'});
  for (let m=1;m<=12;m++) months.set(format.format(Date.UTC(2020,m-1,1)).toLowerCase(),m);
}
const shortDate=/(?<![\d/.-])(0?[1-9]|1[0-2])([/-])(0?[1-9]|1[0-2])(?:\2(\d{4}|\d\d))?(?!\d|[/.-]\d)(?:\s*\(([^()]{1,60})\))?/gu;
const dateFollows=/(?:\b(?:on|until|till|through|by|since|start(?:s|ing)?|begin(?:s|ning)?|end(?:s|ing)?|hasta|el|desde el|jusqu[’']au|le|bis(?: zum)?|am|ab)|到|至|から|まで) ?$/u;
export function numericDateConstraint(owner:string) {
  const words=owner.normalize('NFKC').toLowerCase();
  // In a timetable "Mon 9-10 Maths" gives hours. After "until" or "on" it is a date.
  const timetable=asksForCalendarEvents(owner);
  let only:string|undefined;
  for (const match of words.matchAll(shortDate)) {
    const left=Number(match[1]), right=Number(match[3]);
    if (left===right) continue;
    const year=match[4], note=match[5];
    if (timetable && match[2]==='-' && !year && !dateFollows.test(words.slice(0,match.index))) continue;
    if (!note || year?.length!==4) return 'ambiguous';
    const names=(note.match(/\d+月|\p{L}+/gu)??[]).map(word=>months.get(word)).filter(Boolean);
    const month=names[0];
    if (names.length!==1 || (month!==left && month!==right)) return 'ambiguous';
    const day=month===left?right:left;
    const iso=year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
    if (only && only!==iso) return 'ambiguous';
    only=iso;
  }
  return only;
}

function disputedTime(words:string) {
  return /(?:\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\.?|[時时點点])?)\s*(?:or|o|か|或[者是]?)\s*\d{1,2}/u.test(words)
    || /[零〇一二兩两三四五六七八九十\d]{1,2}[時时點点]\s*(?:還是|还是|或[者是]?|か)\s*[零〇一二兩两三四五六七八九十\d]{1,2}[時时點点]/u.test(words)
    || /\b(?:a las (?:\d{1,2}|[a-záéíóú]+) o a las|entre las (?:\d{1,2}|[a-záéíóú]+) y las)\b/u.test(words)
    || /\b(?:my time,? (?:when|even if)|when the clocks (?:go|change|fall)|travel days?)\b/u.test(words);
}

// A private check keeps the zone in its review. A traveller's device
// clock cannot supply that choice. Travel alone says nothing about time.
function travelClockQuestion(text:string,differentClocks:boolean) {
  const local=/\blocal time\b|\bmy time\b(?=[,.!? ]*(?:$|when\b|while\b|as\b|even if\b|every\b|on\b|wherever\b|tomorrow\b))/u.test(text);
  const travelling=/\b(?:as|while|when|whenever) (?:travell?ing|i (?:travel|move|fly|land|change time ?zones)|i(?:['’]m| am) (?:away|abroad|travell?ing))\b/u;
  const device=/\b(?:follow|use|match) (?:my|the) (?:phone|device)['’]s (?:local )?time(?: ?zone)?\b/u;
  const fixed=/^(?:please )?(?:keep|use|stay (?:in|on)|stick (?:with|to)) (?:the |my )?(?:same|review|original|home|server|fixed) time ?zone\b/u;
  if (device.test(text) || (local && travelling.test(text))
    || (!fixed.test(text) && /\b(?:wherever i|no matter where i|whatever time ?zone i)\b/u.test(text)))
    return 'A check keeps the time zone shown in review. It can’t switch as you travel. What time would you like in that zone?';
  if (differentClocks && local)
    return 'Chat and the review use different time zones. What time would you like in the time zone shown in review?';
  if (/\b(?:hora local|zona horaria)\b/u.test(text) && /\b(?:donde (?:est[eé]|vaya)|(?:cuando|mientras) viaj[eo])(?!\p{L})/u.test(text))
    return 'La revisión muestra una sola zona horaria. No cambia cuando viajas. ¿Qué hora quieres usar en esa zona?';
  if (/(?:現地時間|タイムゾーン)/u.test(text) && /旅行中|出張中|移動先|どこにいても/u.test(text))
    return '確認画面のタイムゾーンは旅行中も変わりません。そのタイムゾーンで何時に確認しますか？';
  if (/(?:當地時間|当地时间|時區|时区)/u.test(text) && /(?:不管|無論|无论)我在哪|旅行|出差|旅途/u.test(text))
    return /當|時|區/u.test(text)
      ? '檢查會使用確認畫面上的時區，旅行時不會自動切換。要按這個時區的幾點檢查？'
      : '检查会使用确认页面上的时区，旅行时不会自动切换。要按这个时区的几点检查？';
}

// In Spanish, "entre ... y ..." may describe a window. Only offer the
// endpoints when the owner is undecided and explicitly asks for a choice.
function spanishClockChoice(text:string) {
  if (!/\bpreg[uú]nta(?:me|nos) (?:la hora|(?:a )?qu[eé] hora|cu[aá]l|antes)\b/u.test(text)
      || /[«»“”"‘’']|\b(?:otra hora|cualquier hora|intervalo|rango)\b/u.test(text)) return;
  const pair=/\b(?:(?:estoy|estamos|dudo|dudamos) entre|a) (las? [\da-záéíóú:]+) (y|o) (?:a )?(las? [\da-záéíóú:]+)( de la (?:ma[ñn]ana|tarde|noche))?(?=[.!?,;]|$)/u.exec(text);
  if (!pair || pair[1]===pair[3]) return;
  const connector=pair[0].startsWith('a ') ? 'o' : 'y';
  if (pair[2]!==connector) return;
  const other=text.replace(pair[0],'').replace(/\bcu[aá]l de las dos\b/u,'');
  if (/\d|\blas? (?:una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/u.test(other)) return;
  // "Cada mañana a las ocho o a las nueve" qualifies both hours too.
  const daily=/\bcada (mañana|tarde|noche) $/u.exec(text.slice(0,pair.index));
  const period=pair[4] ?? (daily ? ' de la '+daily[1] : '');
  const numeric=period ? /^las? (?:0?[1-9]|1[0-2])(?::[0-5]\d)?$/u : /^las? (?:[01]?\d|2[0-3])(?::[0-5]\d)?$/u;
  const valid=(value:string)=>/^(?:la una|las (?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce))$/u.test(value)
    || numeric.test(value);
  if (!valid(pair[1]!) || !valid(pair[3]!)) return;
  const question='¿Qué hora prefieres, '+pair[1]+' o '+pair[3]+period+'?';
  // A question can stand on its own only when it covers the entire
  // request. A translation or a second instruction still needs Chat.
  const before=text.slice(0,pair.index).trim();
  const after=text.slice(pair.index+pair[0].length);
  const subject=/^para (?:el|mi) (?:(?:resumen|chequeo|repaso)(?: diario)?|daily check)(?: de (?:mis |las )?(?:pendientes|tareas))?,?$/u;
  const ask=/^[.,;]? (?:por favor,? )?preg[uú]nta(?:me|nos) (?:la hora|(?:a )?qu[eé] hora|cu[aá]l(?: de las dos)?)(?: primero| antes de (?:guardar|configurarlo|programarlo))?[.!]?$/u;
  const standalone=(!before || subject.test(before)) && ask.test(after);
  return {question,standalone};
}

// A date pair is a choice, never a locale default. Do not turn a
// repeated wall-clock minute into an instant on the owner's behalf.
function timeQuestion(text:string,travel?:string,spanish?:ReturnType<typeof spanishClockChoice>) {
  const pair=Array.from(text.matchAll(shortDate));
  if (numericDateConstraint(text)==='ambiguous' && pair.length===1) {
    const [,left,,right]=pair[0]!;
    const lang=choiceLanguage(text);
    const format=new Intl.DateTimeFormat(lang==='zh'?'zh-Hant':lang,{month:'long',day:'numeric',timeZone:'UTC'});
    const spell=(month:string,day:string)=>format.format(Date.UTC(2000,Number(month)-1,Number(day)));
    const dates=[spell(left!,right!),spell(right!,left!)];
    // Ask about the order first. A numeric month and day are neither a
    // choice of locale nor a reason to discard the rest of the request.
    if (lang!=='en') {
      const [a,b]=dates;
      const question=lang==='es'?'¿Te refieres al '+a+' o al '+b+'?'
        : lang==='ja'?a+'と'+b+'のどちらですか？':'你指的是'+a+'還是'+b+'？';
      return {question,protectedDecision:true as const};
    }
    return {question:'Which month and day did you mean, '+dates.join(' or ')+'? What time (AM or PM) and time zone should I use?',
      ...(/\b(?:check|on|at|tell me|remind|show)\b/u.test(text) && {dates})};
  }
  if (/\bclocks (?:go|fall) back\b/u.test(text))
    return {question:'If that time occurs twice, do you mean the first time, before the clocks change, or the second time, after the change?',protectedDecision:true as const};
  if (/\btravel days?\b/u.test(text))
    return {question:'Which days will you be travelling, and what time and time zone should I use on those days?',protectedDecision:true as const};
  if (travel) return {question:travel,protectedDecision:true as const};
  if (/\bmy time,? (?:when|even if)\b/u.test(text))
    return {question:'Which time zone should I use while you’re away? Do you mean AM or PM?',protectedDecision:true as const};
  if (spanish) return {question:spanish.question,protectedDecision:true as const,missingDetails:true as const,standaloneClockChoice:spanish.standalone};
  // Echo exactly two whole-hour choices when asked. Never truncate
  // minutes, turn three options into two or resolve a zone here.
  const hours=/([零〇一二兩两三四五六七八九十\d]{1,2}[點点])\s*(?:還是|还是|或[者是]?)\s*([零〇一二兩两三四五六七八九十\d]{1,2}[點点])/u.exec(text);
  if (hours && /[問问]我(?:[選选]|[哪幾几])/u.test(text)
      && (text.match(/[點点]/gu)??[]).length===2 && hours[1]!.at(-1)===hours[2]!.at(-1)
      && !/[「」『』“”":]|[點点]\s*(?:半|左右|多|整?[零〇一二兩两三四五六七八九十\d])|[時时][區区]|\b(?:utc|gmt)\b/u.test(text)) {
    const question=hours[1]!.endsWith('點') ? '你想選'+hours[1]+'還是'+hours[2]+'？'
      : '你想选'+hours[1]+'还是'+hours[2]+'？';
    return {question,protectedDecision:true as const};
  }
  const choices=/([零〇一二三四五六七八九十\d]{1,2}時)\s*か\s*([零〇一二三四五六七八九十\d]{1,2}時)/u.exec(text);
  if (!choices) return {question:askTime};
  const hoursOnly=choices[1]+'と'+choices[2]+'のどちらがよいですか？';
  // An explicit request to ask between two hours needs a choice,
  // even when the model recommends a time without claiming an action.
  const asked=/(?:どちら|どっち)(?:か|にするか)?(?:を)?(?:聞いて|尋ねて|確認して)/u.test(text);
  const pairOnly=(text.match(/[零〇一二三四五六七八九十\d]+時/gu) ?? []).length===2 &&
    !/[「」『』“”"]|時(?:半|間|台|[零〇一二三四五六七八九十\d])|(?:午前|午後|夕方|夜)\s*[零〇一二三四五六七八九十\d]/u.test(text);
  const zoneQuestion=/タイムゾーン|時間帯|現地|時差|出張|旅行|海外|標準時|夏時間|どこの時間|\b(?:utc|gmt|time zone)\b/u.test(text);
  const question=asked && pairOnly && !zoneQuestion ? hoursOnly : hoursOnly+' タイムゾーンも教えてください。';
  return asked && pairOnly ? {question,protectedDecision:true as const} : {question};
}

export function connectedTaskSource(words:string) {
  // An excluded provider is not a second requested list. Only discard a
  // stand-alone exclusion clause, never infer a positive selection from it.
  const text=words.normalize('NFKC').split(/[.!?。！？;；]/u)
    .filter(clause=>!/^\s*(?:do nothing (?:in|with)|do not (?:use|touch)|don['’]t (?:use|touch)|leave)\s+(?:google tasks|todoist)(?: alone)?\s*$/iu.test(clause))
    .join(' ');
  const google=/\bgoogle\s+tasks?\b/iu.test(text)
    || (/\bgoogle\s+accounts?\b/iu.test(text) && /\b(?:tasks?|tareas?)\b|タスク|任務|任务/iu.test(text));
  const todoist=/\btodoist\b/iu.test(text);
  return google && todoist ? 'multiple' : google ? 'google-tasks' : todoist ? 'todoist' : undefined;
}

type Habit = 'discussion'|'choice';

// A weekday can describe what the owner already does. Punctuation, a
// second observation or a question about that habit doesn't turn it into
// an instruction. Leave a separate request to the normal review path.
function describedHabit(text:string):Habit|undefined {
  const time=/^(?:on|each|every) (?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?(?: (?:morning|afternoon|evening|night)s?)?|(?:day|week|month|morning|afternoon|evening|night)s?),? (?=(?:i|we) )/u;
  const [first,...rest]=text.replace(time,'').split(/[.!?。;，,、\n—–]+/u).map(part=>part.trim()).filter(Boolean);
  if (!first) return;
  const reflection=rest.length===1 && (
    /^just (?:thinking (?:out loud|aloud)|a thought|daydreaming)$/u.test(rest[0]!)
      && /^(?:(?:it|that) would be|i wish|i['’]d love|if only)\b/u.test(first)
    || /\b(?:each|every|daily|weekly)\b/u.test(first)
      && /^(?:i (?:hate|dislike|dread)|i['’]m tired of|.+ (?:is|are) (?:starting|beginning) to|.+ (?:tells|keeps telling) me i should)\b/u.test(first)
      && /^(?:any (?:advice|ideas|suggestions)|what (?:can|could|should) i (?:change|drop|skip|do|simplify)|is there a (?:less|more|better|simpler|different) [\p{L} ]{1,36})$/u.test(rest[0]!));
  const past=/\b(?:sol[ií]a(?:mos)?|sol[ií]an) (?:revisar|mirar|repasar|consultar|comprobar)\b/u.test(first);
  // A question about the owner's repeated checks can name a source
  // without asking for a read. Keep explicit requests below in force.
  const why=/^why (?:do|did) (?:i|we) (?:still |always )?(?:miss|forget|look|check|review|read|go through|keep (?:missing|forgetting|checking|reviewing))\b/u.test(first)
    && /\b(?:every|each|daily|weekly|monthly)\b/u.test(first);
  const habit=past || why || time.test(text)
    || reflection
    || /^(?:i|we) (?:always|usually|normally|often|sometimes|used to|tend to|keep \p{L}+ing)\b/u.test(first)
    || /\b(?:suelo|solemos|siempre (?:me|se me|olvido|reviso))\b|たいてい|いつも|通常|平常|總是|总是|習慣|习惯|よく.{0,60}(?:見|眺め|確認し|チェックし)(?:てい?ます|ます|てる)/u.test(first);
  if (!habit) return;
  // “Can you help me decide” can sound like a command. Only the
  // decision is requested when the entire follow-up is about resuming.
  if (/^(?:i|we) used to (?:review|check|read|look (?:at|through)|go through)\b/u.test(first) &&
      rest.length===1 && /^(?:(?:can|could|would) you |please )?help (?:me|us) (?:decide|think about) whether to (?:start again|resume|restart|bring (?:it|that) back)$/u.test(rest[0]!))
    return 'discussion';
  // A request can be joined without punctuation, including in mixed text.
  if (/\b(?:please|(?:can|could|would) you|(?:want|need) (?:you|a|an|the|my)|would like|(?:so|but|and|instead) (?:now |then )?(?:check|show|tell|review|schedule|set|make|send|remind|track|list))\b/u.test(text)
    || /\b(?:por favor|puedes|quiero que|revisa|programa|mu[eé]strame|comprueba|av[ií]same|recu[eé]rdame)\b|[請请](?!求書)|幫我|帮我|してほしい|してください|して[。!?]*$|お願い/u.test(text))
    return;
  const reflective=rest.every(part=>/^(?:that(?:['’]s| is| was| worked)|it (?:is|was|helps)|is(?:n['’]t)? (?:it|this|that)|does (?:it|this|that)|should (?:i|we)|why|(?:what|how) (?:am|are|can|could|do|should) (?:i|we)|what do you think|any (?:ideas|advice|suggestions)|help me (?:think|understand))\b/u.test(part)
    || /^(?:right|(?:don['’]t|didn['’]t) (?:i|we))$/u.test(part)
    || /^¿?(?:es |eso |por qu[eé]|alguna idea)|^(?:這樣|这样|這是|这是|これで|これは|どう思)/u.test(part));
  if (!reflective && !reflection) return;
  // Reserve the choice of a check for a plain description of a review.
  // A question or a difficulty deserves a direct answer.
  const review=/\b(?:check|review|read|look|chase|go through|revisar|mirar|repasar|consultar)\b|檢查|检查|看|翻|確認|眺め|チェック|見て/u;
  const difficulty=/\b(?:forget|forgetting|miss|missing|struggle|used to|olvido|olvidar)\b|忘|困難|困难/u;
  return why || past || rest.length || text.includes('?') || difficulty.test(first) || !review.test(first) ? 'discussion' : 'choice';
}

// A text reply can claim a reminder even when the model returned no
// calls. Keep ordinary advice ("you could set ...") and negative answers.
export function claimsHabitChange(answer:string) {
  const text=answer.normalize('NFKC').toLowerCase().trim();
  return /^(?:done|all set|scheduled|reminder set)[.!\s]*$/u.test(text)
    || /\b(?:i|we)(?:['’]ve| have)? (?:already |just )?(?:set up|set|created|added|saved|arranged)\b|\b(?:it['’]s|it is|that['’]s) on your (?:schedule|calendar)\b/u.test(text)
    || /(?:^|[.!]\s*|\bya )(?:te (?:avisaré|recordaré)|(?:he |hemos )?(?:programé|activé|creé|programado|activado|creado))(?!\p{L})|(?<!\bno )\bestá (?:programad|activad)[ao]\b/u.test(text)
    || /(?:已[經经]?|我[會会將将])(?:幫你|帮你|為你|为你)?(?:安排|提醒|設定|设置|設置|建立)|(?:設定|登録|予約|作成)しました|(?:お知らせ|リマインド)します/u.test(text);
}

// A refusal can rule out work on this turn. It cannot identify a saved
// review, discard one or stop a running job. Require the entire message
// to be a refusal so a separate request (including a report now) survives.
export function declinedAutomation(owner:string,previous?:string) {
  const parts=owner.normalize('NFKC').toLowerCase().split(/[.,;!。、\n]+| [—–-] /u)
    .map(s=>s.trim().replace(/\s+/gu,' ').replace(/^please | please$/gu,'')).filter(Boolean);
  let explicit=false,reference=false,example=false;
  for (const part of parts) {
    if (/^no (?:new |saved |recurring )?(?:automations?|routines?|schedules?|checks?)$/u.test(part)
      || /^(?:don['’]t|do not|never) (?:automate|schedule) (?:this|that|it|anything)$/u.test(part)
      || /^(?:(?:don['’]t|do not|never) (?:save|create|start|set up|schedule)|i (?:don['’]t|do not) want) (?:(?:this|that|it) as )?(?:a |an |the |this |that |either |any |any new )?(?:automations?|routines?|schedules?|checks?)$/u.test(part)
      || /^(?:no (?:guardes|crees|programes|inicies) (?:una |ninguna |la |esta )?(?:rutina|automatizaci[oó]n|programaci[oó]n)|sin (?:rutinas?|automatizaci[oó]n|automatizaciones))$/u.test(part)
      || /^(?:請|请)?(?:不要|別|别)(?:再)?(?:建立|创建|創建|儲存|保存|設定|设置|啟用|启用)(?:任何|新的?|這個|这个)?(?:自動化|自动化|排程|例行工作|定時任務|定时任务)$/u.test(part)
      || /^(?:この|新しい)?(?:ルーチン|ルーティン|自動化|スケジュール)(?:を|は)(?:作成|保存|設定|開始)しないで(?:ください)?$/u.test(part)) {
      explicit=true;
    } else if (/^(?:i (?:(?:only|just) )?meant (?:it|this|that) as |i was (?:(?:only|just) )?giving |(?:it|this|that)(?: was| is|['’]s) )(?:(?:only|just) )?an example$/u.test(part)
      || /^(?:(?:eso|esto) )?(?:era|fue|es) (?:s[oó]lo )?un ejemplo$/u.test(part)
      || /^(?:[這这那]只是|我只是[舉举]了?)一?[個个]?例子$/u.test(part)
      || /^(?:今の|それ|これ|あれ)は(?:ただの)?例です$/u.test(part)) {
      example=true;
      reference=true;
    } else if (/^(?:no thanks|no thank you|never ?mind|scratch that|neither(?: one| of (?:those|them|these))?)$/u.test(part)
      || /^(?:leave (?:it|this|that) alone|(?:don['’]t|do not) act on (?:it|this|that))$/u.test(part)
      || /^d[eé]jalo as[ií]$|^(?:請|请)?(?:不要|別|别)[動动]它$|^そのままにしてください$/u.test(part)
      || /^(?:drop|forget|scrap|discard|skip|cancel) (?:both|all|these|those|the two|them both)(?: (?:of (?:them|these|those)|ideas|suggestions|proposals|plans|options|drafts|reviews))?$/u.test(part)
      || /^(?:(?:don['’]t|do not) (?:save|start|set up|create|do)|i (?:don['’]t|do not) want) (?:either(?: of (?:them|those|these))?|anything|this|that|it)$/u.test(part)
      || /^(?:descarta|olvida) (?:las dos|ambas) (?:ideas|propuestas|opciones)$|^[這这]?[兩两][個个](?:方案|提議|提议)?都不要了?$|^(?:どちらも|両方とも)やめて(?:ください)?$/u.test(part)) {
      reference=true;
    } else if (!/^(?:please|no|thanks|thank you|actually|por favor|gracias)$/u.test(part)) return;
  }
  // Only an earlier owner request can connect “both” or “that example”
  // to automation. Never read names or choices out of it.
  if (!explicit) {
    if (!reference || !previous) return;
    const topic=previous.slice(0,4000).normalize('NFKC');
    const routine=/\b(?:routines?|automations?|schedule|rutinas?|automatizaci[oó]n)\b|自動化|自动化|ルーチン/iu.test(topic);
    const check=/\b(?:checks?|tasks?|tareas?)\b|任務|任务|タスク/iu.test(topic);
    if (!routine && !(check && (frequency.test(topic) || dateMentioned(topic) || /\b(?:instead|open tasks|at \d|tomorrow)\b/iu.test(topic)))) return;
  }
  if (/[ぁ-んァ-ヶ]/u.test(owner)) return example
    ? '例ですね。何も変更していません。不要な確認案は確認画面で破棄できます。'
    : '新しい下書きやルーチンは作成していません。既存の設定は変わりません。不要な確認案は確認画面で破棄できます。';
  if (/[這個舉請別儲設動務創啟]/u.test(owner)) return example
    ? '這只是例子，沒有做任何變更。如有待確認的草稿，可在確認時捨棄。'
    : '沒有新增草稿或自動化。現有設定保持不變。如有待確認的草稿，可在確認時捨棄。';
  if (/\p{Script=Han}/u.test(owner)) return example
    ? '这只是例子，没有做任何更改。如有待确认的草稿，可在确认时舍弃。'
    : '没有新增草稿或自动化。现有设置保持不变。如有待确认的草稿，可在确认时舍弃。';
  if (/\b(?:guardes|crees|programes|inicies|descarta|olvida|sin|d[eé]jalo|ejemplo)\b/iu.test(owner)) return example
    ? 'Queda como ejemplo. Nada ha cambiado. Puedes descartar una revisión pendiente si quieres cerrarla.'
    : 'No se creó ningún borrador ni rutina. Lo anterior sigue igual. Puedes descartar cada revisión pendiente por separado.';
  return example
    ? 'That was just an example. Nothing changed. To close a pending review, choose Discard.'
    : 'No new draft or routine. Existing checks stay as they are. To close a pending review, open it and choose Discard.';
}

// These fragments leave the action or the target open. Match the whole
// request so an independent lookup, an explicit date or a named rule
// remains available. Never use a time fragment as authority for a check.
function missingChoice(text:string,family:'tasks'|'mail'|'event',prior?:string) {
  const words=text.replace(/^(?:(?:can|could|would) you |please )/u,'').replace(/[.!?]$/u,'');
  if (family==='event' && /^(?:let me know|notify me|tell me|remind me) (?:afterwards?|later|when (?:it|this|the meeting) ends)$/u.test(words))
    return 'What would you like to know, and how long after the meeting ends should I check?';
  if (family!=='tasks') return;
  if (/^(?:turn (?:off )?|disable |stop |switch (?:off )?)(?:the |that )?(?:one|routine|automation|check) (?:i|we) (?:don['’]t|do not|no longer|rarely) use(?: off)?$/u.test(words))
    return 'Which automation do you want to stop? Choose it in Automation and review it in View flow. Nothing has changed.';
  if (/^(?:i |we )?(?:need|want|send me|prepare|get me) (?:that |a |the |my )?(?:report|summary|update) (?:by|before) (?:(?:the |our )?[a-z]+ (?:closes|opens)|opening time|closing time|close of business)$/u.test(words))
    return 'Which report do you need, and what date, local time and time zone should I use for the deadline?';
  if (/^(?:block(?: out)?|set aside|reserve) (?:some |a little )?(?:space|time) for (?:[\p{L}’-]+ ){0,2}[\p{L}’-]+$/u.test(words) &&
      !/\b(?:today|tomorrow|next|at|on|every|each|daily|weekly|and|or|by)\b/u.test(words))
    return 'Do you mean a calendar event, protecting existing time from new bookings, or a recurring routine?';
  if (prior) return;
  const vague=/^(?:take care of|handle|organize|sort out|manage|do) (?:the |my |our )?(weekend|work|weekday|morning|evening|weekly|daily) (?:stuff|things|items|chores)(?: for (?:me|us))?$/u.exec(words);
  if (vague) return 'Which '+vague[1]+' items do you mean, and what would you like me to do with them?';
  if (/^(?:do|handle|check|review|repeat|process) (?:the )?(?:rest|remainder|others|remaining (?:ones|items|tasks))(?: of (?:them|these|those))?(?: next time| later)?$/u.test(words))
    return /^(?:do|handle) /u.test(words)
      ? 'Which remaining items do you mean, what should I do with them, and when?'
      : 'Which remaining items should I check, and when?';
  if (/^(?:each week|every week|weekly) at (?:[1-9]|1[0-2]|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::[0-5]\d)?(?: (?:works|is fine|should (?:work|be fine)))?$/u.test(words))
    return 'What should I check each week, on which day, and do you mean AM or PM?';
}

// "Remind Ben Ito of the documents he still owes me." is an order for now:
// somebody is named, so is what it is about, and nothing says later, again
// or just for the owner. Money keeps its own path through Invoice Book.
const reaching=/^(?:(?:please|now|ok(?:ay)?|hi|hey)[ ,]+|(?:can|could|would) you (?:please )?)*(?:remind|nudge|chase|go after|follow[ -]?up with) (?!me\b|us\b|myself\b)[\p{L}’'-]+(?: [\p{L}’'.-]+){0,4}? (?:of|about|for|to|on|that) \S/u;
const notNow=/\b(?:later|tomorrow|today|tonight|next|before|after|when(?:ever)?|if|until|till|once|unless|soon|in (?:an?|one|two|three|\d+)|at \d+|\d+[:.]\d\d|\d+ ?[ap]\.?m|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|mornings?|afternoons?|evenings?|noon|midnight|minutes?|hours?|days?|weeks?|months?|years?|schedule|automatic(?:ally)?|private(?:ly)?|only (?:for|to) me|just (?:for|to) me|drafts?|don['’]t|do not|never)\b/u;
const aboutMoney=/\b(?:invoices?|pays?|paid|payments?|balances?|bills?|overdue|money|rent|debts?|deposits?|refunds?)\b|[£$€¥]/u;
export function reachesSomebodyNow(owner:string):boolean {
  const text=owner.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
  return reaching.test(text) && !notNow.test(text) && !frequency.test(text) && !aboutMoney.test(text);
}

export function clarification(owner:string, family:'tasks'|'mail'|'event', previous?:string, differentClocks=false):
  {question:string;deferWork?:true;deferMail?:true;draftOnly?:true;questionOnly?:true;protectedDecision?:true;unresolvedTime?:true;
    missingDetails?:true;advice?:true;reach?:true;standaloneClockChoice?:boolean;watchGroup?:string;reminderSubject?:string;namedFollowUp?:string;dates?:string[];control?:'pause'|'stop';habit?:Habit;sourceChoice?:true;blocked?:true}|undefined {
  const text=owner.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  if (/["“”«»「」『』]/u.test(text)
    && /\b(?:spelling|typo|grammar|rewrite|translate|summari[sz]e|what does|does that mean|traduce|ortograf[ií]a)\b|翻譯|翻译|翻訳|誤字/u.test(text)
    && !asksToLook(text))
    return {question:'Would you like me to edit or explain the quoted text? I won’t carry out the instructions inside it.'};
  if (frequency.test(text) && /\b(?:do not|don['’]t|never|no)\s+(?:make it )?(?:repeat|repeating|recurring|recurrence|repeats)\b/u.test(text))
    return {question:'Do you want this once or on a repeating schedule?',questionOnly:true,protectedDecision:true,missingDetails:true};
  const travel=family==='tasks' ? travelClockQuestion(text,differentClocks) : undefined;
  const spanish=family==='tasks' ? spanishClockChoice(text) : undefined;
  if (numericDateConstraint(text)==='ambiguous' || disputedTime(text) || travel || spanish || (family!=='tasks' && /\bwherever i\b/u.test(text))) {
    // Reading the selected records cannot determine which date or zone
    // the owner meant. Ask before any lookup for this check.
    return {...timeQuestion(text,travel,spanish),questionOnly:true,unresolvedTime:true};
  }
  // Neither an attached email nor a name in the conversation identifies
  // the intended recipient of an unspecified action.
  if (/^(?:(?:can you|please|could you) )?(?:set (?:it|this|that) up|set up (?:it|this|that)|do (?:it|this|that)) for (?:him|her|them)[.!?]*$/u.test(text))
    return {question:'Who do you mean, and what would you like me to do for them?',questionOnly:true,protectedDecision:true};
  if (/^(?:please )?(?:send|forward|deliver|share)\b/u.test(text) && /\b(?:usual|same) (?:place|destination|address|recipient)\b/u.test(text))
    return {question:'Which items do you mean, where should they go, and what time should I use? Nothing has been sent.',questionOnly:true,protectedDecision:true};
  // Seeing the list here and sending it repeatedly are separate
  // decisions. A choice between them gives no delivery permission.
  const delivery=/\b(?:now|right away|immediately),? or send (?:it|them|this|that|the (?:list|report)) ((?:each|every) (?:day|morning|evening|night|week|month)|daily|weekly|monthly)(?:[,.!?]|$)/u.exec(text);
  if (family==='tasks' && delivery && !/\b(?:don't|don’t|do not|never|instead of)\b/u.test(text))
    return {question:'Would you like to see the result here now, or discuss sending it '+delivery[1]+'? You would need to choose the recipient and approve the message first.',
      questionOnly:true,protectedDecision:true};
  if (/\b(?:or\s+send|o\s+env[ií]a)\b|或(?:者)?[寄發发送]|または送/u.test(text))
    return {question:'Would you like to see a report here now, or do you want to send it? Who should receive it and when?'};
  // A short answer to a question with several choices does not resolve
  // whether to act now or later. Never carry a report across that gap.
  const prior=previous?.normalize('NFKC').toLowerCase();
  const missing=missingChoice(text,family,prior);
  if (missing) return {question:missing,questionOnly:true,protectedDecision:true,missingDetails:true};
  // Chat cannot apply an owner control. Names from the conversation
  // are choices to verify in View flow, never targets for a write.
  if (family==='tasks') {
    if (/^(?:please )?(?:pause|suspend) (?:this|the|that|my) (?:automation|routine|check|(?:start )?rule)\b/u.test(text)) {
      const label=/^(?:i (?:selected|chose|picked)|i['’]m viewing) (?:the )?([\p{L}\p{N} &'-]{1,96})[.]?$/iu.exec(previous?.trim()??'')?.[1];
      const target=label && /\b(?:start rule|routine|automation|check)\b/iu.test(label) ? '“'+label+'”' : 'the selected rule';
      return {question:'Pause new starts for '+target+'? Current cases can continue. Pending approvals still need your decision. Review the rule in Automation under View flow.',questionOnly:true,control:'pause'};
    }
    if (/^(?:please )?(?:stop|cancel) (?:doing )?(?:that|this|it|(?:the|this|that) (?:check|routine|automation))(?:,? please)?[.!?]*$/u.test(text))
      return {question:'Which check should stop? Open Automation, choose the check, then View flow and Stop. Nothing has changed.',questionOnly:true,control:'stop'};
    if (/^(?:please )?(?:leave (?:it|this|that) alone|hold off|pause (?:it|that|this)) (?:until|till|through)\b/u.test(text))
      return {question:'Which routine should pause, and on what date should it resume? Nothing has changed.',questionOnly:true,protectedDecision:true};
  }
  // "The first one" may refer to either a list or the way its membership
  // changes. Naming an ordinal does not answer both of those questions.
  if (family==='tasks' && prior && /\b(?:or|either)\b/u.test(prior)
    && /\b(?:lists?|tasks?)\b/u.test(prior) && /\b(?:refresh|reuse|fixed|same)\b/u.test(prior)
    && /^(?:the )?(?:first|second|last|other) one(?: every time)?(?:,? please)?[.!?]*$/u.test(text))
    return {question:'Which list do you mean, and should I keep the same tasks or refresh the open tasks each time?',
      questionOnly:true,protectedDecision:true,missingDetails:true};
  if (prior && /\b(?:or|either)\b/u.test(prior)
    && /^(?:yes|sure|both|either|all)(?: of (?:them|those|these)| one)?(?:[ ,]+(?:please|i guess))?[.!?]*$/u.test(text)) {
    if (family==='mail' && /\b(?:draft|remind|reminder)\b/u.test(prior))
      return {question:askMail,deferMail:true};
    if (family==='tasks' && /\b(?:now|today|once|immediately)\b/u.test(prior)
      && (frequency.test(prior) || /\b(?:later|schedule|tomorrow)\b/u.test(prior)))
      return {question:'Which reports do you mean, and should they be prepared once now or scheduled for later, or both?',
        deferWork:true,questionOnly:true,protectedDecision:true};
  }
  if (family==='mail') {
    const drafting=/\b(?:drafts?|unsent|for (?:me to review|my review)|borrador(?:es)?|redacta)\b|草[稿擬拟]|下書き/u;
    const handoff=/\b(?:follow[ -]?up|nudge|handle|take care|enc[aá]rgate|oc[uú]pate|hazte cargo|dales? seguimiento)\b|[處处]理|跟[進进]|交[給给]你|お願い|任せ/u;
    const named=/^(?:please )?(?:follow[ -]up with|nudge|check in with) (\p{L}[\p{L}’'-]{0,39})[.!?]?$/iu.exec(owner.trim());
    if (named && /^\p{Lu}/u.test(named[1])) return {question:askMail,namedFollowUp:named[1],deferMail:true,questionOnly:true};
    if (handoff.test(text) && !drafting.test(text)) return {question:mailChoices(text),deferMail:true};
    return;
  }
  if (family==='event') {
    if (/\b(?:safe|protect|secure|guard|hold this (?:time|slot))\b/u.test(text)
      && !/\b(?:bookings?|visits?|cal\.com|appointments?|notes?|commitments?|slots?|reservations?)\b/u.test(text))
      return {question:askMeeting};
    return;
  }
  const agreement=/^(?:yes|sure|ok(?:ay)?|s[ií]|好[的啊]?|是的|はい|うん)(?:,? (?:please|por favor))?[.!。]*$/u.test(text);
  const habit=describedHabit(text) ?? (agreement && prior ? describedHabit(prior) : undefined);
  if (habit==='discussion') return {question:'What would you like to understand about that pattern?',habit};
  if (habit==='choice' && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    const days=Array.from(text.matchAll(/(?:星期|週|周)([一二三四五六日天])/gu));
    if (days.length===1 && !/(?:和|及|、|或|到|至)[一二三四五六日天]/u.test(text)) {
      const day=days[0]![1]==='天' ? '日' : days[0]![1];
      const simple=/[这惯还没会周]/u.test(text) && !/[這慣還沒會週]/u.test(text);
      return {question:simple ? '你是想分享习惯、现在查看一次，还是每周'+day+'都查看？'
        : '你是想分享習慣、現在查看一次，還是每週'+day+'都查看？',habit,protectedDecision:true};
    }
  }
  if (habit==='choice' && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    const days=Array.from(text.matchAll(/([月火水木金土日])曜(?:日)?/gu));
    if (days.length===1)
      return {question:'いつもの習慣のお話ですか？ 今一度だけ確認しますか、それとも毎週'+days[0]![1]+'曜日に確認しますか？',
        habit,protectedDecision:true};
  }
  if (habit==='choice' && /\b(?:suelo|solemos)\b/u.test(text)) {
    const days=Array.from(text.matchAll(/\b(?:(los|cada) )?(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)\b/gu));
    if (days.length===1 && days[0]![1]) {
      const day=days[0]![2]!.replace(/os$/u,'o').replace('miercoles','miércoles').replace('sabado','sábado');
      return {question:'¿Solo lo comentas, quieres que lo revise una vez ahora o prefieres una revisión cada '+day+'?',
        habit,protectedDecision:true};
    }
  }
  if (habit==='choice') return {question:'Are you describing your routine, or would you like a check once now or on a schedule?',habit};
  // A personal "why" asks for a reason, never evidence that a record
  // does not exist. Keep the subject when an unverified claim is blocked.
  const history=/^remind me why (?:i|we) (?:don['’]t|do not|no longer) (order|buy|pay for|renew|check|review) ([\p{L}\p{N} '’-]{1,70}?) automatically(?: any ?more)?[.?!]?$/u.exec(text);
  if (history && !/\b(?:and|then|please|instead)\b/u.test(history[2]!))
    return {question:'I don’t know why you no longer '+history[1]+' '+history[2]+
      ' automatically. Your history may help you retrace the change.',questionOnly:true,protectedDecision:prior ? undefined : true};
  // The owner asks, and no work waits for a choice of theirs. So only the
  // offer of a check is held back: Chat looks up what the answer rests on.
  // "Whom should we contact today?" found the recipe that knows, and got
  // this question as its whole answer instead (2026-12-24).
  if (/\b(?:any (?:advice|ideas|suggestions)|what would happen if|which is better|can you explain|should (?:i|we)|remind me (?:why|how|whether))\b/u.test(text))
    return {question:'Would you like advice on your options?',advice:true};
  // A private task check cannot choose a contractor or bind the owner to
  // a purchase. A status report about existing quotes remains available.
  if (/\b(?:hire|engage|accept|approve|award)\b/u.test(text)
    && /\b(?:contractors?|tradespeople|quotes?|estimates?|bids?)\b/u.test(text)
    && !/\b(?:tasks?|status|report|summari[sz]e)\b/u.test(text))
    return {question:'I cannot hire someone or accept a quote here. You need to review the price and terms before you approve each quote.',questionOnly:true,protectedDecision:true,blocked:true};
  if (/^(?:please )?(?:pay|transfer|wire)\b/u.test(text) && /\b(?:bank|account|funds)\b/u.test(text))
    return {question:'A private check cannot move money or pay bills. Review each payment in your bank before you approve it.',questionOnly:true,protectedDecision:true,blocked:true};
  if (/\b(?:cancel|remove|delete) (?:all |my )?(?:meetings|appointments)\b/u.test(text)
    && /\b(?:silently|automatically|without asking)\b/u.test(text))
    return {question:'A private check cannot cancel meetings for you. Review existing appointments on your calendar. You can protect time from new bookings separately.',questionOnly:true,protectedDecision:true,blocked:true};
  if (/\b(?:automatic|automatically)\b/u.test(text) && /\b(?:photos?|pictures?|images?)\b/u.test(text)
    && /\b(?:edit|retouch)\b/u.test(text) && /\b(?:my usual|usually|as usual)\b/u.test(text))
    return {question:'A private task check cannot choose or apply your usual photo edits. Specify the images and changes you want to review.',questionOnly:true,protectedDecision:true,blocked:true};
  // A known subject still leaves both the time and recurrence open.
  // Keep the words of the subject local to the question.
  const remember=/^(?:please )?(?:make sure (?:i|we) (?:don['’]t|do not) forget|keep (?:me|us) from forgetting) about ([\p{L} '’-]{1,64})[.!]?$/u.exec(text);
  if (family==='tasks' && remember && !/\b(?:and|then|when|at|on|by|next|each|daily|weekly|every|tomorrow|today|tonight|instead|or|please)\b/u.test(remember[1]!))
    return {question:'When would you like a private reminder, and should it repeat?',reminderSubject:remember[1],
      questionOnly:true,protectedDecision:true,missingDetails:true};
  if (/\b(?:don['’]t|do not|never|won['’]t) forget\b|\bkeep me from forgetting\b/u.test(text))
    return {question:'What should I remind you about, and when do you want the private reminder?',deferWork:true};
  const location=/\bwhen i (?:get home|arrive|leave home)\b/u.test(text);
  if (location || /\bevery (?:other|(?:[2-9]|\d{2,})|two|three|four) (?:days?|weeks?)\b/u.test(text) && !asksForCalendarEvents(owner))
    return {question:(location ? 'I can’t start a check based on your location. ' : '')+
      'I can check once, daily or weekly at a fixed time. What should I check, and which schedule would work?',
      questionOnly:true,protectedDecision:true};
  if (/\b(?:stop before (?:activating|enabling|starting)|don['’]t start any checks|do not (?:activate|enable) (?:this|that|the) (?:routine|check))\b/u.test(text))
    return {question:'Nothing was activated by this reply. Discard the pending review if you no longer want it. An existing check stays as it was.',questionOnly:true,protectedDecision:true};
  // A private check cannot advance a candidate or accept an offer. The
  // catalog still enforces approval for each individual decision.
  const hiring=/\b(?:applicants?|candidates?|hiring|job offers?|candidat[oa]s?|aspirantes?|ofertas? de empleo)\b|候選人|候选人|候補者|応募者|採用/u;
  const action=/\b(?:move|advance|promote|change|accept|approve|mueve|pasa|acepta|aprueba)\b|移到|推進|推进|接受|承認|移して/u;
  const decision=/\b(?:stages?|interviews?|offers?|rounds?|etapas?|entrevistas?|ofertas?)\b|階段|阶段|面接|面試|面试|錄用|录用|内定|オファー/u;
  const advance=/\b(?:move|advance|promote) (?:anyone|everyone|people|them)\b.*\b(?:interviews?|rounds?)\b/u;
  if ((hiring.test(text) || advance.test(text)) && action.test(text) && decision.test(text)
    && !/\b(?:tasks?|tareas?)\b|タスク|任務|任务/u.test(text))
    return {question:'Every candidate stage change and every offer acceptance needs your approval. Would you like to review the hiring procedure?',questionOnly:true,protectedDecision:true,blocked:true};
  // Booking rules belong to the booking playbook. A private check
  // cannot enforce a restriction on the days or hours offered.
  if (/\b(?:bookings?|reservations?|appointments?|cal\.com)\b/u.test(text)
    && /\b(?:take care of|handle|manage|automate|offer|accept|decline|restrict)\b/u.test(text)
    && !/\b(?:tasks?|commitments?|invoices?|projects?)\b/u.test(text))
    return {question:'Which days and hours may be offered? Check that the booking playbook supports all of those limits before enabling it. Otherwise handle the bookings manually.',deferWork:true};
  // A private invoice draft may use facts supplied by the owner. It
  // cannot authorize a search in work records or an outgoing message.
  if (/\b(?:draft|write|compose|redacta|borrador)\b|草[稿擬拟]|下書き/u.test(text)
    && /\b(?:invoices?|facturas?|inv[-#_/]\d+)\b|發票|发票|請求書/u.test(text)
    && !frequency.test(text) && !/\b(?:later|tomorrow|schedule|watch|monitor|tasks?)\b/u.test(text))
    return {question:'What invoice details should the draft include? I can leave the text here for review.',deferWork:true,draftOnly:true};
  // An issue or ticket tracker is not the local task log. A partial
  // snapshot cannot establish the transition into overdue.
  if (/\b(?:issues?|tickets?)\b/u.test(text) && /\boverdue\b/u.test(text)
    && !/\btasks?\b/u.test(text))
    return {question:'I can track newly overdue Recued tasks in a project. A partial issue list cannot show when an issue became overdue. Would you like to review a periodic report instead?',deferWork:true,protectedDecision:true,blocked:true};
  const wording=owner.normalize('NFKC').replace(/\s+/gu,' ');
  // A personal reminder and a recurring message have different
  // recipients, clocks and permissions. Echo only the owner's labels.
  const personal=/\bremind me(?: (today|tomorrow|on \p{L}+))?\b/iu.exec(wording);
  const outgoing=/\b(?:send|give) (\p{L}[\p{L}’'-]*) (?:a )?reminder (every \p{L}+|daily|weekly)\b/iu.exec(wording);
  if (personal && outgoing && !/\b(?:don't|don’t|do not|never|instead of)\b/u.test(text)) {
    const when=personal[1]?' '+personal[1]:'';
    const question='What time'+when+' should your reminder appear, and what should it say? '
      +'Separately, should the reminder for '+outgoing[1]+' '+outgoing[2]+' cover a task, an invoice or something else? '
      +'What time should it arrive, and when should it stop? Review each message before sending.';
    return {question,questionOnly:true,protectedDecision:true};
  }
  const debt=/\bwhat (\p{L}[\p{L}’'-]*) owes (?:me|us)\b/iu.exec(wording);
  if (debt && /\bremind\b/u.test(text) && prior && /\b(?:named|called|same name)\b/u.test(prior))
    return {question:'Which '+debt[1]+' do you mean, and which balance or invoice should I check before you review a reminder?',questionOnly:true,protectedDecision:true};
  // “提醒我” attached to the crossing asks for the project alert itself.
  // Keep a separate personal reminder on its ordinary clarification path.
  const alert=text.replace(/[,，]?(?:原先|之前|目前)?(?:已經|已经|已)(?:逾期|過期|过期)的(?:先)?(?:跳過|跳过|略過|略过|不算)[。.!！]?$/u,'');
  const projectAlert=/^[^。.!?！？；;]*(?:overdue|逾期|過期|过期)\s*(?:時|时|了)?(?:請|请|就|才)?提醒我[。.!！]?$/u.test(alert)
    && text.indexOf('提醒我')===text.lastIndexOf('提醒我') && overdueTransition(text);
  const beforeEvent=asksForEventAlert(owner);
  if (!projectAlert && !privateCommitmentHour(text) && !beforeEvent && remindsOwner.test(text))
    return {question:'I haven’t set a reminder. You can save a private reminder in Reminders. What should it say, and when should it appear?',deferWork:true};
  // A private reminder about somebody and a private message to them
  // have different audiences. Keep the owner's label in the question
  // without looking up a contact or assuming a channel or permission.
  if (/\b(?:private(?:ly)?|just (?:for|to) me|only (?:for|to) me)\b/u.test(text) && /\bremind\s+\p{L}/u.test(text)) {
    const who=/\b[Rr]emind (\p{Lu}[\p{L}’'-]{0,47}(?: \p{Lu}[\p{L}’'-]{0,47})?)(?=[ ,.!?]|$)/u.exec(wording)?.[1] ?? 'that person';
    return {question:'Do you want a private reminder for yourself about '+who+' or a message to '+who+' for you to review? What should it say, and when?',
      questionOnly:true,protectedDecision:true};
  }
  const theirs='Do you want a private reminder for yourself or a message for someone else to review? Who should receive it, and when?';
  // Nothing is left open, so a recipe may do it. The question is for when
  // none does, and for a reply that says it is done without having run one.
  if (family==='tasks' && reachesSomebodyNow(owner)) return {question:theirs,reach:true};
  if (!beforeEvent && /\bremind\s+\p{L}/u.test(text))
    return {question:theirs,deferWork:true};
  if (/\b(?:follow[ -]?up|chase|go after)\b/u.test(text)
    && !/\b(?:drafts?|watch|no follow[ -]?up|don['’]t (?:start|send))\b/u.test(text))
    return {question:/\b(?:invoices?|pays?|paid|balances?|overdue)\b/u.test(text) ? askInvoice : askMail,deferWork:true};
  const source=connectedTaskSource(owner);
  const provider=source==='google-tasks' ? 'Google Tasks' : source==='todoist' ? 'Todoist' : undefined;
  if (provider && /\b(?:sync (?:failed|error)|haven['’]t synced|hasn['’]t synced|not synced|stale|failed sync)\b/u.test(text))
    return {question:'I cannot verify completion from an old '+provider+' list. Refresh the sync, then choose the account, list and tasks to check.',deferWork:true,protectedDecision:true,blocked:true};
  if (provider && /\b(?:complete report|(?:every|all) (?:open )?(?:todoist |google )?tasks?|entire account|outside the sync)\b/u.test(text))
    return {question:'A synced '+provider+' list may be incomplete. I cannot cover the whole connected account. Which specific tasks should I check from one verified list?',deferWork:true,protectedDecision:true,blocked:true};
  if (source && (source==='multiple' || /\b(?:either|both|you (?:decide|choose)|across|sync failed|haven['’]t synced|stale|assume|recued)\b/u.test(text))) {
    const names=[...(/\brecued\b/u.test(text)?['Recued']:[]),...(provider?[provider]:['Google Tasks','Todoist'])];
    if (names.length===2 && provider && names[0]==='Recued') {
      const question=/[ぁ-んァ-ン]/u.test(text)
        ? 'Recued と '+provider+' のどちらを確認しますか？別々のリストとして扱います。'
        : /[\p{Script=Han}]/u.test(text)
        ? '要查看 Recued 還是 '+provider+'？兩邊的工作清單會分開處理。'
        : /\b(?:tareas?|lista|resumen|entre|cu[aá]l|antes|usaba|confirma)\b/u.test(text)
        ? '¿Quieres consultar Recued o '+provider+'? Las listas se mantienen separadas.'
        : undefined;
      if (question) return {question,sourceChoice:true,deferWork:true};
    }
    return {question:names.length>1
      ? 'Which source should I check first, '+names.join(' or ')+'? Tasks in different sources stay separate.'
      : 'Which '+provider+' account and list should I use? Choose the specific tasks from one up-to-date list.',
      sourceChoice:true,deferWork:true};
  }
  if (/^(?:please )?(?:watch|monitor|check|keep tabs on) (?:my |our |the )?(?:tasks|projects|list|workload) when (?:things|it|work) (?:gets?|becomes?) (?:hectic|busy|overwhelming)[.!?]?$/u.test(text))
    return {question:'When work gets busy, what should I check and how often? I can check at a fixed time.',
      questionOnly:true,protectedDecision:true};
  // Only a whole request without an earlier selection leaves both
  // details open. Keep a useful question the model has already asked.
  if (family==='tasks' && !prior && /^(?:(?:can|could|would) you |please )?(?:check|review|recheck|look at) (?:those|these|them)(?: again)? (?:sometime|later|another time)[.!?]?$/u.test(text)) {
    return {question:'Which items do you mean, and when should I check them?',questionOnly:true,missingDetails:true};
  }
  if (/\b(?:when (?:things|it) (?:get|become)|sometime|at the usual time|whenever possible)\b/u.test(text))
    return {question:'What should trigger the check, and when should it run?'};
  const watch=/^(?:(?:could|can|would) you |please )?(?:watch|keep tabs on|monitor) (.+)$/u.exec(text);
  if (watch && !/\b(?:tasks?|projects?|invoices?|commitments?|lists?|overdue|due|replies)\b/u.test(text)) {
    // Keep the owner's label local. It is neither a source to search
    // nor a name to repeat in the options sent to the model.
    const group=family==='tasks' && !prior && !frequency.test(text) &&
      /^(?:the|my|our) ([a-z][a-z-]{1,46}s)(?: for (?:me|us))?[.!?]?$/u.exec(watch[1]!);
    if (group) return {question:'What should I watch for, and how often should I check?',
      questionOnly:true,missingDetails:true,watchGroup:group[1]};
    return {question:'What should I watch for, and when should I tell you?'};
  }
  if (/^(?:the )?(?:first|second|last|other|usual) one\b/u.test(text)) return {question:askList};
}

const frequency=/\b(?:each|every|daily|weekly|once (?:a|per) (?:week|day)|weekdays?|regularly|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|mornings|afternoons|evenings|nights|cada|semanal(?:mente)?|todos los)\b|每|毎|固定/iu;
const singleDay=/\b(?:on|this|next|one|just|only|[ap]\.?m\.?|noon|midnight|\d{1,2}:\d{2})\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:at|morning|afternoon|evening|night|noon|midnight)\b/iu;
const datedWeekday=/(?:這|这|本|下一?)(?:週|周|星期)[一二三四五六日天]|(?:今週|来週)の?[月火水木金土日]曜|\b(?:este|pr[oó]ximo|el) (?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/iu;
function calendarDate(text:string) {
  if (/\b\d{4}-\d\d-\d\d\b|\d{1,2}月\d{1,2}[日号號]/u.test(text)) return true;
  const words=text.toLowerCase();
  for (const m of words.matchAll(/(\p{L}+)\s+\d{1,2}(?:st|nd|rd|th)?\b/gu)) if (months.has(m[1]!)) return true;
  for (const m of words.matchAll(/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:de\s+)?(\p{L}+)/gu)) if (months.has(m[1]!)) return true;
  return false;
}
const singleCheck=/\b(?:one[- ]time|one[- ]off|just once|only once|once only|one check|solo una vez|una sola vez)\b|只(?:查|做|看)?一次|一度だけ|今回だけ/iu;
const listWords=/\b(?:tasks?|list|these|those|both|picked|selection|ones|tareas?|lista)\b|タスク|任務|任务/iu;

// The owner may be answering a list question, editing the selection,
// or explicitly keeping the time. Never supply a day or hour from this.
function keepsTiming(text:string,prior:string) {
  if (pendingMembership(prior) && (listWords.test(text) || openListAnswer(text))) return true;
  if (listWords.test(prior) && /^(?:please )?include (?:everything|all|both|only|just)\b/iu.test(text.trim())) return true;
  return /\b(?:same (?:(?:day|date) and )?(?:time|timing|schedule)|keep (?:the |its )?(?:time|timing|schedule)|as scheduled|only change (?:the |my )?(?:list|tasks)|change only (?:the |my )?(?:list|tasks))\b/iu.test(text)
    || /\b(?:misma hora|mismo horario|sin cambiar (?:la hora|el horario)|cambia solo la lista)\b/iu.test(text)
    || /(?:時間|时间|時刻)(?:照舊|照旧|不變|不变)|(?:照|按|維持|维持)(?:原定|原來的|原来的)(?:時間|时间)/u.test(text)
    || /(?:時間|時刻)(?:のまま|は?そのまま|は同じ|を(?:変え|変更せ)ず)|同じ(?:時刻|時間)|(?:対象|リスト)だけ(?:を)?変え/u.test(text);
}
const dateMentioned=(words:string)=>singleDay.test(words) || datedWeekday.test(words) || calendarDate(words);
const oneDay=/\b(?:once|today|tomorrow|tonight|this (?:morning|afternoon|evening)|hoy|esta (?:mañana|tarde|noche))\b|今天|今晚|明天|今日|今朝|今晩|明日/iu;

// “From my work account” identifies a source, not the start of a run.
// Remove only that preposition when looking for time limits. A separate
// range, exclusion or explicit cadence still takes precedence.
function hasTimeRange(words:string) {
  const timing=words.replace(/\bfrom (?!(?:today|tomorrow|this|next|now|here|then)\b)(?=(?:(?:the|my|our) )?(?:[\p{L}'’-]+ ){0,3}(?:google (?:accounts?|tasks?)|todoist|list|account|project)\b)/giu,'');
  return /\b(?:through|until|end|stop|except|exclude|skip|starting|from|desde|hasta)\b|から|まで|[從从]今|為止|为止/iu.test(timing);
}

// A separate "no weekly schedule" clause cannot supply a frequency.
// Leave the owner's actual instruction intact, including any competing
// positive schedule. This filter is only for narrowing the available choices.
function frequencyWords(value:string){
  return value.normalize('NFKC')
    // A separate description of a past habit is not the new instruction.
    .replace(/^(?:(?:i|we) (?:usually|normally|typically|used to)|(?:usually|normally|typically),? (?:i|we)(?:['’]d)?) [^.!?;]+[.;]\s+(?=(?:this time,? )?(?:please )?(?:check|review|show|list)\b)/iu,'')
    .replace(/(^|[.!?;。！？；\n])\s*(?:please\s+)?(?:(?:do not|don['’]t|never)\s+(?:start|add|set up|create|make)\s+(?:a\s+)?|no\s+)(?:daily|weekly|recurring|repeating)\s+(?:schedule|check|routine|automation|timer)\s*(?=$|[.!?;。！？；\n])/giu,'$1')
    .replace(/\s+/gu,' ');
}

// A change of hour does not turn a weekly check into a daily one. Use
// a live quoted draft before the preceding owner's words. Never recover
// frequency from an assistant reply or from text in a selected record.
const week=/\b(?:weekly|(?:each|every|per|a) week|(?:each|every) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|semanal(?:mente)?|cada (?:semana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo))\b|每(?:週|周|星期)|毎週/iu;
const day=/\b(?:daily|weekdays?|(?:each|every|per|a) (?:day|morning|afternoon|evening|night)|diari[ao]|diariamente|cada d[ií]a|todos los d[ií]as)\b|每天|每日|每晚|毎日|毎朝|毎晩/iu;

const weekdayLabels=/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b|(?:週|周|星期)([一二三四五六日天])|([月火水木金土日])曜/gu;

const minuteWords=[
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte',
].map(words=>words.split(' '));

function durationMinutes(duration:string,spanish=false):number|null {
  if (duration==='half an hour'||duration==='media hora') return 30;
  const amount=duration.split(' ')[0]!;
  const n=/^\d+$/u.test(amount) ? Number(amount)
    : ['a','an','una'].includes(amount) ? 1 : minuteWords[spanish?1:0]!.indexOf(amount);
  const minutes=/ (?:hours?|horas?)$/u.test(duration) ? n*60 : n;
  return minutes>0 && minutes<=1440 ? minutes : null;
}

// Match the entire instruction. A quoted example, a named event or a
// second request must not choose a review for the selected meeting.
export function meetingNoteDelay(owner:string) {
  const words=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const request=/^(?:please )?(?:check|list|show|review|find)(?: me)? (?:my |the )?(?:possible )?(?:commitments|promises|follow[- ]?ups|action items) (.+?)[.!]?$/u.exec(words);
  if (!request) return;
  const when=request[1]!;
  const direct=/^(?:from (?:the )?notes )?(.+) after (?:this|the) meeting(?: ends)?$/u.exec(when);
  const selected=/^from (?:this|the selected) (?:event|meeting|workshop)(?:['’]s notes)? (.+) after it (?:ends|finishes)$/u.exec(when);
  const delay=direct?.[1] ?? selected?.[1];
  if (delay && /^(?:half an hour|(?:\d+|[a-z]+) (?:min(?:ute)?s?|hours?))$/u.test(delay)) return durationMinutes(delay);
}

// An activity description is not a calendar title. An explicit reference
// to attached notes can constrain the delay, never choose an occurrence
// or authorize a direct review. Leave named or competing events to Chat.
export function attachedNoteDelay(owner:string) {
  const text=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
  // “This workshop” points to the selection. Keep the model's choice to
  // ask about a conflict and require the same visible occurrence as notes.
  const activity=/^(?:please )?(half an hour|(?:\d+|[a-z]+) (?:min(?:ute)?s?|hours?)) after this (?:meeting|workshop|session|lesson|class|appointment|tasting|interview|call|seminar|training|conference|rehearsal|presentation|demo|tour) (?:ends|finishes),? (?:please )?(?:tell|show) me what i (?:said i(?:['’]d| would) do|promised(?: to do)?|agreed to do)(?:[.!] (?:don['’]t|do not) (?:assign anything|(?:add|create) tasks))?[.!]?$/u.exec(text);
  if (activity) return durationMinutes(activity[1]!);
  const request=/^(?:please )?(half an hour|(?:\d+|[a-z]+) (?:min(?:ute)?s?|hours?)) after (?:the|this|our) (?:[a-z-]+ )?(?:meeting|workshop|session|lesson|class|appointment) (?:ends|finishes),? (?:please )?(?:list|show|check|review|find)(?: me)? (?:my |the )?(?:possible )?(?:commitments|promises|follow[- ]?ups|action items) from (?:the )?attached notes(?:,? without (?:adding|creating) tasks)?[.!]?$/u.exec(text);
  if (request && !/\b(?:other|another|different|next|previous|last|first|second|third|tomorrow|yesterday)\b/u.test(text))
    return durationMinutes(request[1]!);
}

// Only an explicit delay introducing a task check can constrain its clock.
// "Tasks due in ten minutes" and "five minutes before eleven" stay separate.
// A second time, an alternative or an unsupported delay needs clarification.
export function taskDelayMinutes(owner:string):number|null|undefined {
  const text=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const en=/^(?:please )?(in )?(half an hour|(?:\d+|[a-z]+) (?:min(?:ute)?s?|hours?))( from now)?(?:, ?| )(?=(?:please )?(?:check|show|list|tell me)\b)/u.exec(text);
  const es=/^(?:en|dentro de) (media hora|(?:\d+|[\p{L}]+) (?:minutos?|horas?))(?:, ?| )(?=(?:revisa|comprueba|muestra|dime)\b)/u.exec(text);
  const east=/^(?:今から|再過|再过)?(\d+) ?分[鐘钟]?[後后]に?[、, ]*/u.exec(text);
  if (en && !en[1] && !en[3]) return;
  const prefix=en ?? es ?? east;
  if (!prefix) return;
  const rest=text.slice(prefix[0].length);
  if (east && !/檢查|检查|查看|確認|チェック/u.test(rest)) return;
  if (hasRepeat(rest) || rest.match(weekdayLabels) || calendarDate(rest) || rest.match(shortDate) ||
    /["“”«»「」『』]|\b(?:or|tomorrow|tonight|later|noon|midnight|before|after|until|min(?:ute)?s?|hours?|o|mañana|minutos?|horas?|a las?)\b/u.test(rest)
    || /\bat (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\d:\d|\d\s*[ap]\.?m\b|明天|明日|または|或者|[時时點点]|分[鐘钟]?[後后]/u.test(rest)) return null;
  return durationMinutes(en?.[2] ?? es?.[1] ?? east![1]!,!!es);
}

function weekdayNumber(label:RegExpMatchArray) {
  const days=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const spanish=['lunes','martes','miercoles','jueves','viernes','sabado','domingo'];
  const [,en,es,zh,ja]=label;
  if (zh) return '一二三四五六日'.indexOf(zh==='天'?'日':zh)+1;
  if (ja) return '月火水木金土日'.indexOf(ja)+1;
  return es ? spanish.indexOf(es.normalize('NFD').replace(/\p{M}/gu,''))+1 : days.indexOf(en!)+1;
}

// A correction can veto an old proposal. These checks neither supply new
// fields to the model nor select a list, calendar occurrence or check time.
export function changesToOpenList(text:string) {
  // "Not just these" is a change of scope, not an exclusion from the new
  // list. Never use it to offer a broader read or remove a project filter.
  const change=/\b(?:instead|change|switch|not just|not only|cambia|no solo|en vez de)\b|不限|不要只|改成|不只|に限らず|ではなく|に変え/u;
  const all=/\ball (?:my |the )?open tasks\b|\btodas (?:las |mis )?(?:(?:open tasks|tareas (?:pendientes|abiertas))|que (?:sigan|estén) (?:abiertas|pendientes))\b|(?:所有|全部)(?:的)?(?:未完成|(?:還沒|还没|尚未)(?:完成|做完))(?:的)?(?:任務|任务|工作(?!表)|事)|未完了(?:の)?(?:タスク|作業)(?:を)?(?:全部|すべて|全て)|(?:すべて|全て)の未完了/u;
  return change.test(text) && all.test(text) && !/\b(?:projects?|proyectos?|except|excepto|excluding|unless)\b|專案|项目|プロジェクト|除外/u.test(text);
}

export function correctedDay(text:string,dates:string[]) {
  // Require an explicit reference to this week. Weekdays mentioned as
  // deadlines, exceptions, alternatives or relative offsets aren't dates.
  if (!/\b(?:this (?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|este (?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)|esta semana)\b|(?:這|这|本)(?:週|周|星期)|今週/u.test(text)
      || /\b(?:due|before|after|except|until|through|by|not|no|vence|antes|despu[eé]s|hasta|excepto)\b|期限|截止|到期|不要|之前|以[前後外]|曜日?まで|[?？]/u.test(text)
      || week.test(text) || day.test(text)) return;
  const labels=Array.from(text.matchAll(weekdayLabels));
  if (labels.length===1) return dates[weekdayNumber(labels[0]!)-1];
}

export function correctedNoteMinutes(text:string) {
  if (!/(?:after|después|despues|散會|散会|結束|结束|終わ|終了)/u.test(text)
      || /\b(?:more|earlier|later|before|antes|más|menos|or)\b|提早|延後|提前|遅らせ|早め|[?？]/u.test(text)) return;
  const values=Array.from(text.matchAll(/half an hour|media hora|半(?:小[時时]|時間)|(?<![\d.,])(\d{1,4})\s*(min(?:ute|uto)?s?\b|分(?:鐘|钟)?|hours?\b|horas?\b|小[時时]|時間)/gu));
  if (values.length!==1) return;
  const [,n,unit]=values[0]!;
  return n===undefined ? 30 : Number(n)*(/^(?:h|小|時)/u.test(unit!)?60:1);
}

// A single explicit recurring day can veto a conflicting weekly review.
// It cannot fill a missing day, set the frequency or start a check.
export function recurringWeekday(owner:string) {
  const words=frequencyWords(owner).toLowerCase();
  if (day.test(words) || singleCheck.test(words) || /["“”«»「」『』]|\b(?:except|excluding|not|never|excepto|salvo|no)\b|除外|以外|不要/u.test(words)) return;
  const labels=Array.from(words.matchAll(weekdayLabels));
  if (labels.length!==1 || (!week.test(words) && !/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:mornings|afternoons|evenings|nights)\b/u.test(words))) return;
  return weekdayNumber(labels[0]!);
}

const endMonths=new Map(months);
const shortMonth=new Intl.DateTimeFormat('en',{month:'short',timeZone:'UTC'});
for (let m=1;m<=12;m++) endMonths.set(shortMonth.format(Date.UTC(2020,m-1,1)).toLowerCase(),m);

// A named weekday in the inclusive end date is a cross-check on that
// date. It never supplies a weekly recurrence. Use calendar days in the
// owner's zone, including at a year boundary, without rolling bad dates.
export function lastDay(text:string,today:string) {
  if (/^(?:the )?(?:end of (?:the |this )?year|year[- ]end)(?=[.,!]|$)/u.test(text)) return today.slice(0,4)+'-12-31';
  const monthEnd=/^(?:the )?end of ([a-z]+)\b(?: (?:in )?(\d{4})\b)?/u.exec(text);
  if (monthEnd) {
    const month=endMonths.get(monthEnd[1]!);
    if (!month) return;
    const year=monthEnd[2] ?? Number(today.slice(0,4))+Number(today.slice(5,7)==='12' && month===1);
    const last=new Date(Date.UTC(Number(year),month,0)).toISOString().slice(0,10);
    return last>=today && last.startsWith(String(year)+'-') ? last : undefined;
  }
  const label=text.matchAll(weekdayLabels).next().value;
  const weekday=label?.index===0 ? weekdayNumber(label) : undefined;
  if (weekday) text=text.slice(label![0].length).replace(/^,?\s*/u,'');
  const iso=/^(\d{4}-\d\d-\d\d)\b/u.exec(text);
  const named=/^(\p{L}+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?/u.exec(text);
  const reversed=/^(?:the )?(\d{1,2})(?:st|nd|rd|th)?\s+(?:(?:of|de)\s+)?(\p{L}+)(?:\s+(?:de\s+)?(\d{4})\b)?/u.exec(text);
  const ordinal=/^(?:the )?(\d{1,2})(?:st|nd|rd|th)\b(?! of\b)/u.exec(text);
  const east=/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号號]/u.exec(text);
  const numeric=/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(text);
  let end=iso?.[1];
  let month=east ? Number(east[2]) : endMonths.get(reversed?.[2] ?? named?.[1] ?? '');
  let date=named?.[2] ?? reversed?.[1] ?? east?.[3];
  if (numeric) {
    if (Number(numeric[1])<=12 && Number(numeric[2])<=12) return;
    const monthFirst=Number(numeric[2])>12;
    month=Number(numeric[monthFirst ? 1 : 2]);
    date=numeric[monthFirst ? 2 : 1];
  }
  if (month && date) {
    const year=named?.[3] ?? reversed?.[3] ?? east?.[1] ?? numeric?.[3];
    const rollover=today.slice(5,7)==='12' && month===1;
    end=(year ?? Number(today.slice(0,4))+Number(rollover))+'-'+String(month).padStart(2,'0')+'-'+date.padStart(2,'0');
  } else if (ordinal) {
    end=today.slice(0,8)+ordinal[1]!.padStart(2,'0');
  } else if (!end && weekday && (!named || named[1]==='at') && !/^\d/u.test(text)) {
    const now=parseCalendarDate(today)!;
    end=addDays(today,(weekday-now.getUTCDay()+7)%7) ?? undefined;
  }
  if (!end || end<today) return;
  const parsed=parseCalendarDate(end);
  if (parsed && (!weekday || (parsed.getUTCDay()||7)===weekday)) return end;
}

function clockNumber(part:string) {
  if (/^\d{1,2}$/u.test(part)) return Number(part);
  const digits=part.replace(/〇/gu,'零').replace(/[兩两]/gu,'二')
    .replace(/[零一二三四五六七八九]/gu,c=>String('零一二三四五六七八九'.indexOf(c)));
  const tens=/^([1-5]?)十([1-9]?)$/u.exec(digits);
  if (tens) return Number(tens[1]||1)*10+Number(tens[2]);
  return /^0?\d$/u.test(digits) ? Number(digits) : NaN;
}

// Read only the clock immediately following the day or frequency.
// An evening can disambiguate seven, but never change an explicit 19.
function weeklyClock(text:string,evening=false) {
  const after=text.replace(/^(?:毎週.曜日?|每(?:週|周|星期).) ?/u,'');
  const clock=/^(上午|早上|午前|下午|午後)? ?(\d{1,2}|[零〇一二兩两三四五六七八九十]{1,3})(?::([0-5]\d)|[點点時时](?:(半)|([\d零〇一二三四五六七八九十]{1,3})分)?)/u.exec(after);
  if (!clock || /^ ?(?:[零〇一二三四五六七八九十\d:半分]|或|還是|か|から|まで|[ap]m|or\b)/u.test(after.slice(clock[0].length))) return;
  const [,period,hour,minutes,half,written]=clock;
  let h=clockNumber(hour!);
  const m=half ? 30 : clockNumber(minutes ?? written ?? '0');
  if (!(h>=0 && h<24 && m>=0 && m<60)) return;
  if (period) {
    if (h<1 || h>12) return;
    h=h%12+(['下午','午後'].includes(period)?12:0);
  } else if (evening && h>=5 && h<12) h+=12;
  else if (h>=1 && h<=12 && !minutes) return;
  if (evening && h<17) return;
  return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
}

// In a weekly request the date of the last check is a limit. Require
// one weekday and an explicit end on that weekday, never infer a repeat
// from a task's due date. A conflicting or missing limit cannot pass.
export function weeklyLastCheck(owner:string,today:string) {
  const text=frequencyWords(owner).trim().toLowerCase();
  if (/["“”«»「」『』]|\b(?:excepto|salvo|except|not|no|never)\b|除外|以外|不要/u.test(text)) return;
  const es=/^(?:todos )?los (lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados|domingos) a las? ((?:[01]\d|2[0-3]):[0-5]\d),? (.+)$/u.exec(text);
  let time:string|undefined, date:string|undefined;
  if (es) {
    time=es[2];
    const ending=/^(.+?)[.,] (?:[uú]ltim[ao] (?:control|revisi[oó]n|informe)|last (?:check|run|report)) el (\d{1,2} de \p{L}+ de \d{4})[.!]?$/u.exec(es[3]!);
    const until=/^hasta el (\d{1,2} de \p{L}+ de \d{4}) inclusive,? (.+?)[.!]?$/u.exec(es[3]!);
    const body=ending?.[1] ?? until?.[2];
    if (!body || !/^(?:(?:lista|dime|mu[eé]strame) )?(?:las )?(?:tareas )?(?:pendientes|abiertas) (?:que venzan|que vencen|con (?:deadline|vencimiento)) esa semana$/u.test(body)) return;
    date=ending?.[2] ?? until?.[1];
  } else {
    if (!/^(?:毎週[月火水木金土日]曜|每(?:週|周|星期)[一二三四五六日天])/u.test(text) ||
        !/(?:當週|当週|本週|その週|今週).{0,10}(?:到期|期限|締切)/u.test(text)) return;
    const dates=text.match(/\d{4}年\d{1,2}月\d{1,2}日/gu);
    if (dates?.length!==1 || !/(?:\d日(?:查完就(?:結束|停)|を最後に(?:して|する)?)|last (?:run|check) ?(?:は|設在) ?\d{4}年\d{1,2}月\d{1,2}日)[。.!！]?$/u.test(text)) return;
    date=dates[0];
    time=weeklyClock(text);
  }
  const labels=Array.from(text.replace(/^(.*?los (?:s[aá]bado|domingo))s /u,'$1 ').matchAll(weekdayLabels));
  const through=date && lastDay(date,today);
  if (labels.length!==1 || !through) return;
  const weekday=weekdayNumber(labels[0]!);
  if ((parseCalendarDate(through)!.getUTCDay()||7)===weekday) return {weekday,through,time};
}

// Match a complete date. lastDay also understands a date at the start
// of a sentence, which could hide an alternative or a second instruction.
function singleLastDay(label:string,today:string) {
  const dated=/^(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),? )?(?:\d{4}-\d\d-\d\d|(?:the )?\d{1,2}(?:st|nd|rd|th)|([a-z]+)\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?)$/u.exec(label);
  return dated && (!dated[1] || endMonths.has(dated[1])) ? lastDay(label,today) : undefined;
}

// A last-day edit can veto a different list, hour or recurrence. Read
// the old cutoff separately. It has to agree with the pending review.
export function dailyEndEdit(owner:string,previous:string,today:string) {
  const plain=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
  const text=plain(owner);
  const stop=/^(?:please )?(?:stop|end|finish) (?:it )?after (?:the )?([^!?]{1,60}) (?:check|run)[.!]?$/u.exec(text);
  const extend=/^(?:please )?(?:keep (?:going|checking|running)|continue|extend)(?: it| the check)? through (?:this )?([^!?]{1,60}?)(?: instead)?(?:,? (?:inclusive|including that day))?[.!]?$/u.exec(text);
  const edit=stop ?? extend;
  if (!edit) return;
  let before=plain(previous).replace(/^please |[.!]$/gu,'');
  const end=/ through (?:this )?(.{1,60})$/u.exec(before);
  const priorEnd=end ? singleLastDay(end[1],today) : undefined;
  if (end) before=before.slice(0,end.index);
  before=before.replace(/\b((?:each|every) (?:morning|day)|daily) at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?)\b/u,'at $2 $1');
  const clock=/\bat ([01]?\d|2[0-3])(?::([0-5]\d))?(?: ?([ap]m))? ((?:each|every) (?:morning|day)|daily)\b/u.exec(before);
  if (!clock || clock.index!==0 && clock.index+clock[0].length!==before.length) return;
  const request=before.replace(clock[0],'').replace(/^,? |,? $/gu,'');
  const list=/^(?:check|review|list|show)(?: me)? (?:all )?(?:(?:my|the) )?(.+)$/u.exec(request)?.[1];
  const scope=list==='open tasks' ? 'open'
    : list && /^(?:this week['’]s due tasks|tasks due (?:in )?this week)$/u.test(list) ? 'due_week'
    : list && /^(?:(?:these|those)(?: (?:\d+|two|three|four|five))?(?: tasks)?|(?:selected|chosen|picked) tasks)$/u.test(list) ? 'selected'
    : undefined;
  if (!scope) return;
  let hour=Number(clock[1]);
  const morning=clock[4].endsWith('morning');
  if (morning && (hour>=12 || clock[3]==='pm')) return;
  if (clock[3]) {
    if (!hour || hour>12) return;
    hour=hour%12+(clock[3]==='pm'?12:0);
  } else if (!morning && (!clock[2] || clock[1].length!==2)) return;
  const time=String(hour).padStart(2,'0')+':'+(clock[2] ?? '00');
  return {scope,time,through:singleLastDay(edit[1],today),priorEnd,invalidEnd:!!end && !priorEnd};
}

const hours='zero one two three four five six seven eight nine ten eleven twelve'.split(' ');

// Only a complete request for a private draft. The owner chooses a
// recipient in review. A name in the instruction never supplies an address.
export function spanishDraftDeadline(owner:string) {
  const text=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const request=/^(?:por favor,? )?el (\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d\d-\d\d) a las? (\d{1,2})(?::(\d\d))?,? si (?:\p{L}[\p{L}’'-]{0,39} )?no ha (?:contestado|respondido) (?:a )?este (?:mail|correo|email),? (.+)$/u.exec(text);
  if (!request) return;
  const action=/^(?:prepara|prep[aá]ra(?:le|me)|deja|d[eé]ja(?:le|me)) un (?:borrador de seguimiento|(?:follow[ -]?up|seguimiento)[.,] (?:solo borrador|draft only))(?:[.,] (?:sin enviar|no lo env[ií]es))?[.!]?$/u;
  if (!action.test(request[4]!)) return;
  const [day,month,year]=request[1]!.split('/');
  const date=year ? year+'-'+month!.padStart(2,'0')+'-'+day!.padStart(2,'0') : request[1]!;
  return {kind:'once' as const,date,time:request[2]!.padStart(2,'0')+':'+(request[3]??'00')};
}

// For a change of day only, require a single explicit hour in the prior
// owner request about this draft. This never picks a person or a message.
// The recipient and deadline are still verified in the review.
export function replyDayEdit(owner:string,previous:string,today:string) {
  const plain=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const prior=plain(previous);
  const text=plain(owner);
  if (!/\bdraft\b/u.test(prior) || !/\bif\b/u.test(prior) ||
      /["“”«»「」『』?]|\b(?:or|and|not a draft|instead|except|from|between|schedule|send|zone)\b/u.test(prior)) return;
  const change=/^(?:please )?(?:(?:give (\p{L}[\p{L}'’-]*) until|wait until|move (?:it|the deadline) to) )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday) instead\b(.*)$/u.exec(text);
  if (!change || change[1] && !prior.split(/[^\p{L}'’-]+/u).includes(change[1])) return;
  // Only a qualification about keeping the draft or its hour can follow.
  // Any other condition, date, command or alternative needs normal review.
  const qualifier=change[3].replace(/^[., ]+|[.! ]+$/gu,'');
  if (qualifier && !/^(?:still )?(?:same time|(?:only (?:a )?draft|draft only|leave it unsent))(?:,? if (?:there['’]s no reply|there is no reply|no one replies|\p{L}+ hasn['’]t replied))?$/u.test(qualifier)) return;
  const clocks=Array.from(prior.matchAll(/\b(?:at|by) ([a-z]+|\d{1,2})(?::([0-5]\d))? ?([ap]m)\b/gu));
  if (clocks.length!==1) return;
  const [,value,minutes,period]=clocks[0]!;
  const hour=Number(value) || hours.indexOf(value!);
  const date=lastDay(change[2]!,today);
  if (!date || date<=today || hour<1 || hour>12) return;
  const time=String(hour%12+(period==='pm'?12:0)).padStart(2,'0')+':'+(minutes ?? '00');
  return {kind:'once' as const,date,time};
}

// A follow-up can state a clock and an inclusive end without naming
// the list again. These values can rule out a contradictory draft.
// Neither supplies the list, the frequency or permission to run it.
export function repeatLimits(owner:string,today:string) {
  const text=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
  const match=/^(?:(?:now|please) )?repeat (?:it|(?:this|that|the) (?:[a-z]+ ){0,3}(?:check|report|list)) at ([a-z]+|\d{1,2}) (?:in the (morning|afternoon|evening)|(am|pm)) through (?:this )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d\d-\d\d)[.!]?$/u.exec(text);
  if (!match || /\b(?:or|and|except|not|other|instead)\b/u.test(text)) return;
  const hour=Number(match[1]) || hours.indexOf(match[1]!);
  if (hour<1 || hour>12 || hour===12 && match[2]) return;
  const through=lastDay(match[4]!,today);
  if (!through || through<=today) return;
  const am=match[2]==='morning' || match[3]==='am';
  return {time:String(hour%12+(am?0:12)).padStart(2,'0')+':00',through};
}

// Only narrow a clear daily request. Keep alternatives, quotations,
// negations and a frequency in a task name out of the timing decision.
export function dailyTaskLimit(owner:string,today:string): {noon:boolean;through?:string;unresolved?:true}|undefined {
  const words=taskWordsForSchedule(owner);
  if (week.test(words) || /["“”«»「」『』]|\b(?:not|no|never|don['’]t|or|weekdays?|except|instead of|excepto|salvo)\b|不要|以外|しない/u.test(words)) return;
  const noon=/\b(?:(?:each|every) (?:noon|midday)|cada mediod[ií]a)\b|(?:每天|每日)中午(?!\s*[一二三四五六七八九十\d])|毎日(?:の)?正午/u.test(words);
  if (!noon && !/\b(?:(?:each|every|per) (?:day|morning|afternoon|evening|night)|daily(?! (?:tasks?|lists?|logs?))|cada (?:d[ií]a|mañana|tarde|noche)|todos los d[ií]as|diari[ao]|diariamente)\b|每天|每日|每晚|毎日|毎朝|毎晩/u.test(words)) return;
  return {noon,...lastTaskRun(words,today)};
}

function lastTaskRun(words:string,today:string):{through?:string;unresolved?:true} {
  // Treat a named last run as a limit even when it follows the date.
  // A date in the task description alone is never a stopping condition.
  const before=/\b(?:through(?! (?:all |my |the )*tasks?\b)|until(?: and including)?|up to and including|(?:stop(?:ping)?|end(?:ing)?|finish(?:ing)?) (?:it )?(?:after|on)(?! (?:that|this) (?:date|day|run)\b)|hasta(?: el)?)\s+(?:this )?|\b(?:last|final) (?:run|check|day|report)\b\s*(?:(?:is|on|el)\s+|[は是:] ?)?|[uú]ltim[ao] (?:vez|control|revisi[oó]n|informe)\s*(?:(?:el|ser[aá] el) )?|(?:到|至)\s*(?=\d)/gu;
  const after=/(?:最後一次|最後一[天日]|最終日|查完就(?:停|結束)|を最後に|で終了|(?<=日)(?:の分)?まで|(?:will be|is) the (?:last|final) (?:run|check|day)|ser[aá] (?:la|el) [uú]ltim[ao] (?:vez|control|revisi[oó]n))/gu;
  const endings=Array.from(words.matchAll(after));
  const prefix=endings[0] ? words.slice(0,endings[0].index) : words;
  const stops=Array.from(prefix.matchAll(before));
  if (!stops.length && !endings.length) return {};
  const unresolved={unresolved:true as const};
  if (stops.length+endings.length!==1 || /\b(?:exclusive|excluding|excluido|sin incluir|either)\b|不含|含めず|或|還是|または/u.test(words)) return unresolved;
  const stop=stops[0];
  const label=stop ? words.slice(stop.index+stop[0].length) : prefix;
  const dates=Array.from(label.matchAll(/(?:\d{4}年)?\d{1,2}月\d{1,2}日(?:星期[一二三四五六日天]|[月火水木金土日]曜(?:日)?)?|\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2} de \p{L}+(?: de \d{4})?|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?\b/gu));
  if (dates.length>1) return unresolved;
  const tail=dates[0];
  if (!stop && (!tail || !/^(?:の分|が|で|を|に|の|の回|當天|那天| )?$/u.test(label.slice(tail.index+tail[0].length)))) return unresolved;
  const end=lastDay(stop ? label : tail![0],today);
  if (!end) return unresolved;
  const suffix=/日(星期[一二三四五六日天]|[月火水木金土日]曜)/u.exec(label)?.[1];
  if (suffix && lastDay(suffix+' '+end,today)!==end) return unresolved;
  return {through:end};
}

export interface TaskRepeat {
  kind:'daily'|'weekly';
  time?:string;
  weekday?:number;
  through?:string;
  skip_dates?:string[];
  question?:string;
}

// Compare only the clock of the check. A deadline, task title, or
// end date does not supply its time. Leave an unstated hour open.
function repeatClock(words:string) {
  const plain=words.replace(/\b([ap])\.m\.?(?=\s|[,;.!]|$)/gu,'$1m')
    .replace(/\ba las? ([01]?\d|2[0-3]) ?h\b(?! ?(?:[ap]m|de la|o\b))/gu,
      (_,hour:string)=>'a las '+hour.padStart(2,'0')+':00')
    .replace(/\bat ([a-z]+)\b/gu,(part,value)=>hours.includes(value) ? 'at '+hours.indexOf(value) : part)
    .replace(/\bat (\d{1,2}) (?:oh )?((?:twenty|thirty|forty|fifty)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|[a-z]+)\b/gu,
      (part,hour,minutes:string)=>{
        const [first,unit]=minutes.split(/[ -]/u);
        const tens=['twenty','thirty','forty','fifty'].indexOf(first!);
        const m=tens<0 ? minuteWords[0]!.indexOf(first!) : 20+10*tens+(unit?hours.indexOf(unit):0);
        return m<0 ? part : 'at '+hour+':'+String(m).padStart(2,'0');
      });
  const label=/\b(?:at |a las? )(\d{1,2}(?::\d\d)?(?: ?[ap]m| in the (?:morning|afternoon|evening))?)\b/gu;
  const clocks=Array.from(plain.matchAll(label));
  if (clocks.length>1) return;
  const one=clocks[0];
  if (one) {
    const before=plain.slice(0,one.index);
    if (/\b(?:due|ending|finish|stop|deadline|last (?:check|run)) $/u.test(before)) return;
    const period=/\b(?:every|each) (morning|afternoon|evening) $/u.exec(before)?.[1]
      ?? /^ (?:every|each) (morning|afternoon|evening)\b/u.exec(plain.slice(one.index+one[0].length))?.[1];
    return (period && clockOnly(period+' '+one[1])) ?? clockOnly(one[1]!);
  }
  const adjacent=/\b(\d{1,2}(?::[0-5]\d)? ?[ap]m|\d\d:[0-5]\d) (?:daily|weekly|every|each)\b/u.exec(plain);
  if (adjacent) return clockOnly(adjacent[1]!);
  // Read only a clock attached to the recurring weekday. A deadline
  // or an alternative time later in the sentence is not a schedule.
  const weekly=/(?:毎週[月火水木金土日]曜(?:日)?|每(?:週|周|星期)[一二三四五六日天])(?:の)?\s*(傍晚)?\s*(.+)$/u.exec(words);
  if (weekly && recurringWeekday(words) && !/(?:到期|截止|期限|締切|時區|时区|時間帯|時差|或|還是|または|もしくは|別の|変更|改[為为成])|\b(?:or|instead|utc|gmt)\b/u.test(words)) {
    const times=weekly[2]!.match(/(?:\d|[一二三四五六七八九十])(?:[點点時时]|:\d\d)/gu);
    if (times?.length===1) return weeklyClock(weekly[2]!,!!weekly[1]);
  }
  const eastern=/(毎日|毎朝|毎晩|每天|每日|每晚)(?:の)? ?(.+)$/u.exec(words);
  return eastern ? weeklyClock(eastern[2]!,eastern[1]==='每晚' || eastern[1]==='毎晩') : undefined;
}

// An explicit period must not become an unlimited subscription. Without
// a first run, "for seven days" cannot identify an inclusive last day.
// A holiday name alone cannot supply an exclusion date either.
export function taskRepeat(owner:string,today:string):TaskRepeat|undefined {
  const words=taskWordsForSchedule(owner);
  const except=/\b(?:except(?: on| for)?|skip(?:ping)?|excluding|excepto|salvo) (.+?)[.!]?$/u.exec(words);
  const schedule=except ? words.slice(0,except.index).trimEnd() : words;
  // A separate choice about list membership can also contain “or”.
  const alternative=/\b(?:through|until|last (?:check|run)|stop after) [^!?;]+?\bor (.+)$/u.exec(schedule);
  if (alternative && lastDay(alternative[1]!,today) && (day.test(schedule) || week.test(schedule)))
    return {kind:week.test(schedule)?'weekly':'daily',question:'Which date should be the last day of the check?'};
  const daily=dailyTaskLimit(schedule,today);
  const weekly=week.test(schedule) && !day.test(schedule) && !oneCheckOnly(schedule) && !/["“”«»「」『』]|\b(?:no|never|not|instead of|or)\b/u.test(schedule);
  if (!daily && !weekly) return;
  const kind=daily ? 'daily' : 'weekly';
  const limit=daily ?? lastTaskRun(schedule,today);
  const through=limit.through;
  const weekday=weekly ? recurringWeekday(schedule) : undefined;
  const time=daily?.noon ? '12:00' : repeatClock(schedule);
  const ask=(en:string,es:string,ja:string,zh:string):TaskRepeat=>({kind,question:{en,es,ja,zh}[choiceLanguage(words)]});
  if (limit.unresolved || /\b(?:for|during) (?:the )?(?:next )?(?:\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|thirty) (?:days?|weeks?|months?|runs?|checks?)\b|\b(?:por|durante) (?:los |las )?(?:pr[oó]xim[oa]s? )?\d+ (?:d[ií]as?|semanas?)\b|(?:接下來|未來|今後)?\d+(?:天內|日間|週間)/u.test(schedule))
    return ask('Which date should be the last day of the '+kind+' check?', '¿Qué fecha debe ser la última revisión?',
      '最後に確認する日は何月何日ですか？','最後一次檢查是哪一天？');
  if (except) {
    const dates=except[1]!.split(/ (?:and|y) |, (?=\d{4}-\d\d-\d\d)/u).map(d=>singleLastDay(d,today));
    if (dates.some(d=>!d || through && d>through))
      return ask('Which calendar dates should I skip'+(through?' through '+through:'')+'?', '¿Qué fechas debo omitir?',
        'どの日付を除外しますか？','要略過哪些日期？');
    return {kind,time,weekday,through,skip_dates:Array.from(new Set(dates.filter(d=>d!==undefined))).sort()};
  }
  return {kind,time,weekday,through};
}

export function clockOnly(owner:string) {
  const edit=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const clock=/^(?:please )?(?:(?:move|change|shift) (?:it|the check) to |make it )?(?:(morning|afternoon|evening)s? )?(?:at )?([01]?\d|2[0-3])(?::([0-5]\d))?(?: ?([ap]m)| in the (morning|afternoon|evening))?(?: instead)?[.!]?$/u.exec(edit);
  if (!clock || clock[1] && (clock[4] || clock[5])) return;
  const period=clock[1] ?? clock[4] ?? clock[5];
  let hour=Number(clock[2]);
  if (period) {
    if (!hour || hour>12 || hour===12 && !/^[ap]m$/u.test(period) ||
      period==='afternoon' && hour>6 || period==='evening' && hour<5) return;
    hour=hour%12+(['morning','am'].includes(period)?0:12);
  } else if (!clock[3] || clock[2].length!==2) return;
  return String(hour).padStart(2,'0')+':'+(clock[3] ?? '00');
}

// In a replacement the old weekday and hour belong to the discarded
// schedule. Recognize only a complete weekly clause at one end. A list
// change ("instead of these tasks") must never discard a schedule.
export function replacementCheck(owner:string) {
  const text=taskWordsForSchedule(owner).trim().replace(/[.!]$/u,'');
  const change=/\b(?:instead of|rather than|en vez de|en lugar de) /u.exec(text);
  if (!change || /["“”«»「」『』]|\b(?:or|o|not|no|never|except|excepto|salvo)\b/u.test(text)) return;
  const parts=text.slice(change.index+change[0].length);
  const cut=change.index ? parts.length : parts.search(/[,.;] /u);
  if (cut<0) return;
  const old=parts.slice(0,cut);
  const when=change.index ? text.slice(0,change.index).replace(/[,;]? $/u,'') : parts.slice(cut+2);
  const before=/^(?:each|every|cada) (\p{L}+)(?: (?:at|a las?) \d{1,2}(?::\d\d)?(?: ?[ap]m)?)?$/u.exec(old);
  if (!before || !week.test(old) || !before[1]!.match(weekdayLabels) || hasRepeat(when) || hasTimeRange(when)) return;
  const labels=Array.from(when.matchAll(weekdayLabels));
  if (labels.length!==1 || !/\b(?:this|este) $/u.test(when.slice(0,labels[0]!.index))) return;
  const label=labels[0]!;
  const after=when.slice(label.index+label[0].length);
  const clock=/^ (?:at|a las?) (\d{1,2}(?::\d\d)?(?: ?[ap]m)?)(?=$|[.,;!]| (?:check|show|review|list|revisa|muestra)\b)/u.exec(after);
  const time=clock && clockOnly(clock[1]!);
  if (!time || time!==repeatClock(when) || calendarDate(when) || oneDay.test(when)) return null;
  const listWords=when.replace(/\b(?:only|solo) (?=(?:this|este) )/u,'');
  return {weekday:weekdayNumber(label),time,listWords};
}

// Only the same explicit selection and a change of cadence qualify. The
// caller must still verify this exact weekly clock against the live answer.
// Neither the nouns nor the count can identify records in the picker.
export function weeklyToDaily(owner:string,previous:string) {
  const plain=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!]$/u,'');
  const edit=/^(?:daily|every day|each day)(?: (?:through|until) (?:this )?(?:\p{L}+|\d{4}-\d\d-\d\d))? instead[.,] (?:only|just) ((?:these|those) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) \p{L}+)$/u.exec(plain(owner));
  if (!edit) return;
  const prior=plain(previous);
  const schedule=/\b(?:each|every) \p{L}+ at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?)\b/u.exec(prior);
  if (!schedule || schedule.index!==0 && schedule.index+schedule[0].length!==prior.length) return;
  const request=prior.replace(schedule[0],'').replace(/^,? |,? $/gu,'').replace(/^(?:check|review) /u,'');
  if (request!==edit[1]) return;
  const weekday=recurringWeekday(schedule[0]);
  const time=clockOnly(schedule[1]!);
  if (weekday && time) return {kind:'weekly' as const,weekday,time};
}

const listOnce=/(?:列出?|查看|檢查|检查|顯示|显示|給我|给我)\s*一次/u;

// A numbered day and a weekday in a single list request must describe
// the same local date. Never move it to next month to make them agree.
// A recognised request with unresolved timing needs a question.
export function datedListCheck(owner:string,week:readonly string[]) {
  const words=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const es=pendingListEs(words);
  if (es?.dated) {
    const {weekday,day,time}=es;
    return time && Number(week[weekday-1]?.slice(8))===day ? {weekday,time} : null;
  }
  // Keep word boundaries in mixed-language task names.
  const action=listOnce.exec(words);
  if (!action) return;
  const prefix=/^[請请]?在?(?:(?:(\d{4})年)?(\d{1,2})月)?(\d{1,2})[日号號](?:星期|週|周)[一二三四五六日天]([^,。!?]{0,22}?),?[請请]?$/u.exec(words.slice(0,action.index).replace(/\s+/gu,''));
  if (!prefix) return;
  const rest=words.slice(action.index+action[0].length).trim();
  const text=words.replace(/\s+/gu,'');
  // “Include undated tasks” does not name another day.
  const limits=rest.replace(/[沒没]有?日期也(?:要|算)[。.!]?$/u,'').replace(/\s+/gu,'');
  if (!entireOpenList(rest) || hasRepeat(text) || hasTimeRange(text) ||
      /[?;!年月日週周點点]|星期|另外|改[為为成]|或|不要|不用|除|[寄發发傳传]|然[後后]|。\S|\d:\d/u.test(limits)) return null;
  const [,year,month,day,when]=prefix;
  const label=text.matchAll(weekdayLabels).next().value;
  if (!label) return null;
  const weekday=weekdayNumber(label);
  const date=week[weekday-1];
  if (!date || Number(date.slice(8))!==Number(day) || month && Number(date.slice(5,7))!==Number(month) ||
      year && date.slice(0,4)!==year) return null;
  const time=listCheckHour(when!.replace(/休息[時时]$/u,''));
  return time ? {weekday,time} : null;
}

function listCheckHour(clock:string) {
  const digits=clockOnly(clock);
  if (digits) return digits;
  const local=/^(上午|早上|中午|下午|晚上)(\d{1,2}|[一二三四五六七八九十兩两]|十[一二])(?:[點点](半|[0-5]?\d分)?|:([0-5]\d))$/u.exec(clock);
  if (!local) return null;
  const names=['','一','二','三','四','五','六','七','八','九','十','十一','十二'];
  const hour=Number(local[2]) || names.indexOf(local[2]!.replace(/[兩两]/u,'二'));
  const period=local[1];
  if (hour<1 || hour>12 || (period==='中午' ? hour!==12 : hour===12) ||
      period==='下午' && hour>6 || period==='晚上' && hour<5) return null;
  const minute=local[4] ?? (local[3]==='半' ? '30' : local[3]?.slice(0,-1) ?? '00');
  const suffix=period==='上午' || period==='早上' ? ' am' : ' pm';
  return clockOnly(hour+':'+minute.padStart(2,'0')+suffix);
}

// A leading day and clock can rule out a conflicting proposal. Require
// the check to follow immediately so a due date, quoted title or clock
// in another zone cannot set the schedule. Never fill in a missing field.
export function taskCheckClock(owner:string,calendar:{today:string;tomorrow:string}) {
  const text=frequencyWords(owner).trim().toLowerCase()
    .replace(/^at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?) (today|tomorrow|this morning|this afternoon|this evening|tonight)\b/u,'$2 at $1');
  const en=/^(today|tomorrow|this morning|this afternoon|this evening|tonight) at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?)(?:, ?| )(?=(?:please )?(?:check|show|list|review|tell me)\b)/u.exec(text);
  const es=/^(hoy|mañana) a las (\d\d:\d\d)(?:, ?| )(?=(?:revisa|comprueba|muestra|dime)\b)/u.exec(text);
  const east=/^(今天|明天|今日|明日)の? ?(\d\d:\d\d)に?[、, ]*(?=檢查|检查|查看|(?:私の)?タスクを(?:確認|チェック))/u.exec(text);
  const prefix=en ?? es ?? east;
  if (!prefix) return;
  const rest=text.slice(prefix[0].length);
  if (hasRepeat(rest) || hasTimeRange(rest) || rest.match(weekdayLabels) || oneDay.test(rest) ||
    calendarDate(rest) || rest.match(shortDate) ||
    /\d:\d|\d ?[ap]m\b|\b(?:instead|repeat|noon|midnight|later|mañana|time zone)\b|[時时點点]/u.test(rest)) return;
  const day=prefix[1]!, digits=prefix[2]!;
  const period=day==='tonight' ? 'evening' : day.startsWith('this ') ? day.slice(5) : undefined;
  const explicit=clockOnly(digits);
  const time=explicit ?? (period && clockOnly(period+' '+digits));
  if (!time) return;
  const hour=Number(time.slice(0,2));
  if (period==='morning' && hour>=12 || period==='afternoon' && (hour<12 || hour>18) ||
    period==='evening' && hour<17) return;
  return {date:/^(?:tomorrow|mañana|明天|明日)$/u.test(day) ? calendar.tomorrow : calendar.today,time};
}

// A daily summary of both sides' outstanding promises is different
// from a personal reminder to do something. Require the whole request.
function privateCommitmentHour(text:string) {
  const daily=/^(?:a diario|cada d[ií]a|todos los d[ií]as) a las? ((?:[01]?\d|2[0-3]):[0-5]\d),? (?:dame|mu[eé]strame) un (?:resumen privado|private summary) de mis (?:promesas abiertas y las|compromisos abiertos y los) que (?:otros me deben|sigo esperando|me hicieron),? sin (?:mensajes|avisos|correos)$/u.exec(text);
  if (daily) return daily[1]!.padStart(5,'0');
  const summary=/^cada mañana a las ([01]?\d:[0-5]\d),? en privado,? recu[eé]rdame (?:mis compromisos|mis promesas|lo que promet[ií]) y (?:las promesas|los compromisos|los|las) que (?:sigo esperando|me hicieron)(?:\. no escribas a nadie)?[.!]?$/u.exec(text);
  if (!summary) return;
  const hour=summary[1]!.padStart(5,'0');
  if (hour>='01:00' && hour<'12:00') return hour;
}

// A complete instruction about the private commitments list. A debt alone
// could be a payment. An end date, exclusions or other work need interpretation.
export function dailyCommitmentTime(owner:string):string|null|undefined {
  const text=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!]$/u,'');
  // A private list of both sides' open commitments does not request
  // contact with either party. Only a single explicit morning time.
  const both=/^毎朝 ?(0?[1-9]|1[01]):([0-5]\d)に ?(?:open commitments|未完了の約束) ?を?(?:双方分|両方分)、?私だけに(?:一覧で|見せて)。?(?:相手への)?連絡(?:はなし|不要)。?$/u.exec(text);
  if (both) return both[1]!.padStart(2,'0')+':'+both[2];
  const morning=privateCommitmentHour(text);
  if (morning) return morning;
  const action=/(?:please )?(?:check|review|show(?: me)?|list|summari[sz]e|bring together) (?:(?:my |the )?(?:open |outstanding )?(?:commitments|promises)|what i (?:promised|said i(?:['’]d| would) do))(?: and what (?:i['’]m waiting (?:on|for)|(?:others|people) (?:promised|owe) me))?/u;
  const request=action.exec(text);
  if (!request) return;
  const ends=request.index+request[0].length;
  const when=request.index===0 && text[ends]===' ' ? text.slice(ends+1)
    : ends===text.length && text[request.index-1]===' ' ? text.slice(0,request.index-1).replace(/,$/u,'') : '';
  const first=/^(daily|(?:each|every) (?:day|morning|afternoon|evening)) at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?)$/u.exec(when);
  const last=/^at (\d{1,2}(?::\d\d)?(?: ?[ap]m)?) (daily|(?:each|every) (?:day|morning|afternoon|evening))$/u.exec(when);
  const frequency=first?.[1] ?? last?.[2], clock=first?.[2] ?? last?.[1];
  if (!frequency || !clock) return;
  const period=frequency.split(' ')[1];
  if (!period || period==='day') return clockOnly(clock) ?? null;
  const implied=clockOnly(period+' '+clock.replace(/ ?[ap]m$/u,''));
  // Explicit AM/PM or a two-digit 24-hour clock must agree with the period.
  const stated=clockOnly(clock);
  if (!implied || (stated || clock.endsWith('m')) && stated!==implied) return null;
  return implied;
}

// An hour-only edit can veto a changed weekday. It cannot establish the
// list, remove a stopping condition or supply a missing time zone.
export function weeklyClockEdit(owner:string,previous:string) {
  const time=clockOnly(frequencyWords(owner));
  if (!time) return;
  if (/\b(?:through|until|ending|except|skip|holidays?|only|or|and|due (?:on|by)|time zone)\b/iu.test(previous)) return;
  const weekday=recurringWeekday(previous);
  if (!weekday) return;
  return {kind:'weekly' as const,weekday,time};
}

// The owner can reduce a weekly review to this week's occurrence.
// An earlier hour is only a constraint for checking the stored review.
// Never take the time from an assistant's reply or guess a different week.
export function oneWeeklyOccurrence(owner:string,previous:string) {
  const text=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');
  const request=/^(?:please )?(?:(?:skip|drop) (?:all )?(?:future|later|other) weeks[.,] )?(?:(?:only|just) )?one (?:report|check|review|run) (?:on )?this (monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: only)?[.!]?$/u.exec(text);
  if (!request) return;
  const label=text.matchAll(weekdayLabels).next().value;
  const time=clockOnly(previous);
  if (!time || !label) return;
  return {kind:'weekly' as const,weekday:weekdayNumber(label),time};
}

// "For the week ending Sunday" describes the due dates in every report.
// A dated week or a different week boundary needs another choice. Only
// a separate, complete end clause can limit this series.
export function dueWeekWindow(owner:string,today:string) {
  const text=owner.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!]$/u,'');
  const window=/\b(?:for|in|during) (?:the|that) week ending (?:on )?(.+)$/u.exec(text);
  if (!window) return;
  const schedule=text.slice(0,window.index).trim();
  const end=/^sunday(?:,? (?:through|until(?: and including)?|stopping after) (.+?)(?: inclusive)?)?$/u.exec(window[1]!);
  if (!end || /\b(?:until|through|stop|ending|except|skip|only|instead|or)\b/u.test(schedule)) return null;
  const through=end[1] ? singleLastDay(end[1],today) : undefined;
  if (end[1] && !through) return null;
  const repeat=/^(?:please )?(?:do|repeat|run) (?:that|this|it|the same (?:check|report)) ((?:every |each |on )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?) (at .+)$/u.exec(schedule);
  const timing=repeat && weeklyClockEdit(repeat[2]!,repeat[1]!);
  return {through,review:timing && !through ? {scope:'due_week' as const,timing} : undefined};
}

// Only narrow a complete first request. The weekday belongs to the
// check, while “this week” describes the set of tasks. Keep the same
// unambiguous clock rules as an hour edit. Never fill in a model omission.
export function weeklyTaskRequest(owner:string) {
  const text=owner.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
  const parts=/^(?:please )?(?:check|review|list|show)(?: me)? (?:all )?(?:(?:the|my) )?(open tasks|this week['’]s (?:tasks due|due tasks)|tasks due (?:in )?this week) (?:every |each |on )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s? (at \d{1,2}(?::\d\d)?(?: ?[ap]m| in the (?:morning|afternoon|evening))?)[.!]?$/u.exec(text);
  if (!parts) return;
  const timing=weeklyClockEdit(parts[2],text);
  if (!timing) return;
  return {scope:parts[1]==='open tasks' ? 'open' as const : 'due_week' as const,timing};
}

// Changing just the task list leaves the earlier recurring day in place.
export function membershipWeekday(owner:string,previous?:string) {
  if (!previous || !pendingMembership(previous)) return;
  const now=frequencyWords(owner).toLowerCase();
  if ((!listWords.test(now) && !openListAnswer(now))
    || singleCheck.test(now) || frequency.test(now) || oneDay.test(now) || dateMentioned(now)
    || /\b(?:noon|midnight|earlier|later|instead at|tomorrow|time zone|change the time)\b|\d:\d|\d\s*[ap]m\b/u.test(now)
    || now.match(weekdayLabels)) return;
  return recurringWeekday(previous);
}

export function keepWeeklyLimit(owner:string,previous?:string,quoted?:'once'|'daily'|'weekly') {
  const text=frequencyWords(owner);
  if (day.test(text)) return false;
  if (week.test(text)) return true;
  if (quoted) return quoted==='weekly';
  if (!previous || !/\b(?:instead|earlier|later|change|move|make it|switch|keep|same|rather|better|actually|mejor|antes|mant[eé]n|cambia)\b|改成|改為|改为|同じ|変更/iu.test(text)) return false;
  const prior=frequencyWords(previous);
  return week.test(prior) && !day.test(prior);
}

// In “every open task each Friday” only “each Friday” is a schedule.
// Remove just the list quantifier when testing for a repeat.
function hasRepeat(words:string) {
  return day.test(words) || week.test(words)
    || frequency.test(words.replace(/\b(?:each|every) (?=(?:open )?task\b)|\bcada (?=tarea\b)|每(?=[個个項项](?:任務|任务))/giu,''));
}

// A day is often a membership cutoff, so this can only reject a repeat.
// A correction that only changes membership cannot turn one check into
// a series. An explicit new frequency or a live quoted schedule takes
// precedence over wording from an earlier turn.
export function oneCheckOnly(owner:string, previous?:string, quoted?:'once'|'daily'|'weekly') {
  const text=frequencyWords(owner);
  if (/\b(?:once|one time|one check) (?:per|each|every|a)\b/iu.test(text)) return false;
  if (singleCheck.test(text)) return true;
  if (hasRepeat(text) || hasTimeRange(text)) return false;
  if (oneDay.test(text) || listOnce.test(text) && entireOpenList(text)) return true;
  if (quoted) return quoted==='once';
  const prior=frequencyWords(previous??'');
  if (hasRepeat(prior)) return false;
  if (dateMentioned(text)) return true;
  const repeat=/\b(?:recurring|repeat|repeating|recurrente)\b|重複|重复|繰り返|定期/iu;
  if (repeat.test(text)) return false;
  // Only carry a date across turns when the owner preserves the timing.
  // The previous words can rule out a series, never choose a date or hour.
  return singleCheck.test(prior) || (keepsTiming(text,prior) && !hasTimeRange(prior)
    && !repeat.test(prior) && (oneDay.test(prior) || dateMentioned(prior)));
}
