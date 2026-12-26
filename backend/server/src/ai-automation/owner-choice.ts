// Resolve only the question to ask. These words cannot identify a record,
// grant permission, select a recipient or supply a schedule.
type Language = 'en' | 'es' | 'ja' | 'zh';
type Family = 'tasks' | 'event' | 'mail';

export function choiceLanguage(text:string):Language {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Han}/u.test(text)) return 'zh';
  if (/[¿¡áéíóúñ]|\b(?:para|cada|quiero|tareas?|avisos?|hora|antes|pendientes?|correo|entre|este|confirma|pregunta|tengo|proyectos?|cuentas?|comprueba|reservas?|revisa(?:r|mos)?|borrador|primero|aclaremos|aclara|promesas?|compromisos?|a las|el \d)\b/iu.test(text)) return 'es';
  return 'en';
}

// Preserve owner-written alternatives locally. Only use short paired names,
// never treat a Chat label as an identifier or read a list to infer one.
function namedPair(text:string) {
  const name=String.raw`(?<![\p{Script=Latin}\p{N}])\p{Lu}[\p{Ll}\p{M}'’-]{1,32}(?![\p{Script=Latin}\p{N}])`;
  const pair=new RegExp('('+name+')(?:\\s+(?:o|y(?: a)?|or|and|como a)\\s+|\\s*(?:か|と|も|或|還是|和|跟)\\s*)('+name+')','u').exec(text);
  return pair && pair[1]!==pair[2] ? [pair[1]!,pair[2]!] : undefined;
}

export function ownerChoice(owner:string,family:Family):string|undefined {
  // Quoted instructions and task titles do not express the owner's choice.
  const original=owner.normalize('NFKC').replace(/“[^”]*”|"[^"]*"|«[^»]*»|「[^」]*」|『[^』]*』/gu,'…').trim().replace(/\s+/gu,' ');
  const text=original.toLowerCase();
  if (/\b(?:translate|rewrite|summari[sz]e|spelling|traduce|reescribe|significa)\b|翻譯|翻訳|改寫|書き直/u.test(text)) return;
  const lang=choiceLanguage(original);
  const ask=(en:string,es:string,ja:string,zh:string)=>({en,es,ja,zh})[lang];
  // Require an open decision. A selection, a task that is still open,
  // or a request to check a record does not by itself ask a question.
  const uncertain=/\b(?:undecided|(?:can(?:not|['’]t| not)|unable to) (?:choose|decide|pick|make up my mind)|haven['’]t (?:chosen|decided|made up my mind)|not (?:sure|decided|chosen|set)|before deciding|torn between|falta (?:elegir|acordar|fijar|decidir)|no (?:he (?:elegido|decidido|dicho|escogido|fijado)|s[eé]|tengo (?:claro|una? hora)|elijas|anot[eé]|puse|decid[ií]|est[aá] claro)|no (?:puedo|logro) (?:decidir(?:me)?|elegir)|quiz[aá]|dudo|dudas|(?:necesito|tengo que|quiero|hay que) (?:elegir|decidir))(?!\p{L})|還在|還沒(?:決定|定|選|說|想好)|不確定|無法決定|決定不了|沒(?:決定|定|選|註明|說|想好)|漏寫|也許|可能|未定|迷[うっ]|悩ん|相談|決め(?:てい?な|られな|る前|させ|かね|たい)|書き忘れ|書かなかった|まだだ|かな、/u.test(text);
  const askFirst=/\b(?:ask me|let me (?:choose|decide)|check with me|which (?:one|account|list|project)|preg[uú]nta(?:me)?|aclar[aeá]\w*|confirma|conf[ií]rmalo|cons[uú]ltame|elige conmigo|d[eé]jame decidir|elij[oa]|qu[eé] (?:hora|d[ií]a|zona))\b|先(?:問|確認|確定|釐清|跟我|讓我)|請確認|讓我|哪[一個天裡邊]|聞いて|聞きたい|選ばせ|どちら|どっち|先に確認|か、?確認|かは確認/u.test(text);
  const alternative=/\b(?:either|or|o|whether)\b|還是|或|それとも|か(?:[、\s]|どうか)|どちら|どっち/u.test(text);
  const choice=uncertain || askFirst || alternative && /[?？]/u.test(original);
  const weekly=/\b(?:weekly|(?:each|every) (?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|cada (?:semana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)|todas las semanas|todos los \w+es|semanal|a la semana)\b|毎週|每[週周]|週(?:に|1回)/u.test(text);
  const daily=/\b(?:daily|every day|each day|diari[ao]|todos los d[ií]as|cada (?:d[ií]a|noche|mañana))\b|毎[日朝晩]|每[日天晚]/u.test(text);
  const once=/\b(?:one[ -](?:off|time)|just once|once only|only once|una (?:sola )?vez|solo (?:el|mañana)|puntual|esta vez|excepci[oó]n)\b|[uú]nic[ao]\b|次の.{1,6}だけ|一[度回次]|今回|次だけ|明日だけ|這次|只看|明天|下週/u.test(text);

  if (family==='event') {
    if (!choice && !(alternative && /\b(?:bookings?|reservas?|pages?)\b|予約|預約/u.test(text))) return;
    const notes=/\b(?:notes?|minutes|notas?|actas?)\b|筆記|紀錄|承諾|メモ|議事|約束/u.test(text);
    if (notes && /\b(?:reservas?|bookings?|slots?)\b|預約|予約/u.test(text))
      return ask('Do you want to keep bookings out or review the meeting notes?', '¿Quieres evitar reservas o revisar las notas de la reunión?', '予約を止めますか、それとも会議のメモを確認しますか？','要擋掉預約，還是會後查看筆記？');
    if (notes && /\b(?:minutes?|minutos?|tiempo|despu[eé]s|delay|how long)\b|多久|幾分|何分|どれくらい|待ち時間/u.test(text))
      return ask('How many minutes after the meeting should I check the notes?', '¿Cuántos minutos después de la reunión reviso las notas?', '会議が終わって何分後にメモを確認しますか？','會議結束幾分鐘後要查看筆記？');
    if (weekly && once)
      return ask('Just this once or every week?', '¿Solo esta vez o cada semana?', '今回だけですか、それとも毎週ですか？','只限這一次，還是每週都要？');
    if (/\b(?:booking|reservas?|pages?)\b|ページ|預約|頁面/u.test(text)) {
      const names=namedPair(original);
      if (names) {
        const [a,b]=names;
        return ask('Which booking page, '+a+' or '+b+'?', '¿Qué página de reservas quieres, '+a+' o '+b+'?', '予約ページは'+a+'と'+b+'のどちらですか？','要用哪個預約頁面，'+a+' 還是 '+b+'？');
      }
      return ask('Which booking page do you mean?', '¿Qué página de reservas quieres?', 'どの予約ページですか？','要用哪個預約頁面？');
    }
    return;
  }

  if (family==='mail') {
    if (!choice && !(alternative && !/\b(?:without|never|don’t|do not|sin)\b|不要|禁止|せず|しない/u.test(text))) return;
    const draft=/\b(?:draft|borrador|redacta\w*|guardarlo)\b|下書|文案|草稿|擬稿|擬回信|擬一封|返信案/u.test(text);
    const reminder=/\b(?:aviso|avises|notify|alert|reminder|recordatorio|notificaci[oó]n)\b|通知|提醒|リマイン|私への連絡/u.test(text);
    if (draft && reminder)
      return ask('Would you like a private reminder or an unsent draft?', '¿Prefieres un recordatorio privado o un borrador sin enviar?', '自分への通知と未送信の下書きのどちらですか？','你要私人提醒，還是先寫好草稿？');
    if (draft && /\b(?:send|approv\w*|env[ií]\w*|mandar\w*|visto bueno)\b|核准|再寄|寄出|送[る信]|承認/u.test(text) && !/\b(?:without sending|do not send|sin (?:mandar|enviar)\w*)\b|別寄|不要寄|送らず/u.test(text))
      return ask('Keep a draft only, or review it for sending after approval?', '¿Solo un borrador o quieres revisarlo para enviarlo tras aprobarlo?', '下書きだけですか、それとも承認後に送信したいですか？','只留草稿，還是審核同意後才寄出？');
    if (draft && /\b(?:wait|when|how long|deadline|hora|cu[aá]ndo|esperar|plazo|fecha)\b|いつ|待|日時|期限|幾點|時間|哪天|多久|什麼時候/u.test(text))
      return ask('What date and time should I check for a reply?', '¿Qué día y a qué hora compruebo si hubo respuesta?', '何日の何時まで返信を待ちますか？','要等到哪一天幾點再查看有沒有回覆？');
    if (reminder) {
      const to=/\b(?:for|para|a)\s+(\p{Lu}[\p{Ll}’-]{1,32})\b|(?:給|或|是|か)\s*(\p{Lu}[\p{Ll}’-]{1,32})/u.exec(original);
      const name=to?.[1] ?? to?.[2];
      if (name) return ask('Is the reminder for you or for '+name+'?', '¿El aviso es para ti o para '+name+'?', 'ご自身への通知ですか、それとも'+name+'宛てですか？','要提醒你，還是提醒 '+name+'？');
    }
    return;
  }

  // A choice between accounts or two lists must precede any lookup.
  if (choice && /\b(?:accounts?|cuentas?)\b|帳號|账户|アカウント/u.test(text) &&
      /\b(?:work|business|trabajo|laboral|oficina)\b|工作|公司|仕事|会社|業務/u.test(text) &&
      /\b(?:privad[ao]|private|personal)\b|私人|個人|私用|プライベート/u.test(text))
    return ask('Which account should I use, work or personal?', '¿Qué cuenta quieres usar, la del trabajo o la personal?', '仕事用と個人用のどちらのアカウントを使いますか？','要使用工作帳號還是私人帳號？');
  if (choice && /\b(?:commitments?|compromisos?|promesas?)\b|承諾|約束/u.test(text) &&
      /\b(?:others|prometido|dem[aá]s|otros|debo|espera\w*)\b|別人|對方|相手|他人/u.test(text))
    return ask('Your promises, or what others promised you?', '¿Lo que prometiste tú o lo que otros te prometieron?', '自分の約束と相手の約束のどちらを確認しますか？','要看你答應的事，還是別人答應你的事？');
  const project=/\b(?:projects?|proyectos?|alerts?|overdue|retrasos?)\b|專案|項目|逾期|期限切れ|プロジェクト/u.test(text);
  if (choice && project && (alternative || uncertain || /どちら|哪|elige|cu[aá]l|which project/u.test(text))) {
    const names=namedPair(original);
    if (names) {
      const [a,b]=names;
      return ask('Which project, '+a+' or '+b+'?', '¿Qué proyecto quieres, '+a+' o '+b+'?', a+'と'+b+'のどちらのプロジェクトですか？', '要選 '+a+' 還是 '+b+' 專案？');
    }
  }
  if (choice && /\b(?:which project|qu[eé] proyecto)\b|哪(?:個|一個)?(?:專案|項目)|どのプロジェクト/u.test(text))
    return ask('Which project should I watch?', '¿Qué proyecto quieres vigilar?', 'どのプロジェクトを確認しますか？','要查看哪個專案？');
  if (choice && /\b(?:backlog|ya (?:est[aá]n|vencid\w*|atrasad\w*)|anterior\w*|already overdue)\b|已經|舊的|原來|すでに|過去分|古い|antiguas/u.test(text)
      && (project || /\b(?:alertas?|atrasad\w*|vencid\w*)\b|期限|通知/u.test(text)))
    return ask('Only newly overdue tasks or also those already overdue?', '¿Solo los nuevos retrasos o también las tareas que ya están atrasadas?', '今後期限を過ぎる分だけですか、それともすでに期限切れの分も含めますか？','只看之後新逾期的工作，還是也要包含已經逾期的？');

  // Ask about the list only when both alternatives are still live.
  // A request to choose tasks later can still use the ordinary list picker.
  const all=/\b(?:todo|todos|todas?|completa|abiert\w*|all|open|full list|nuevas)\b|全部|全件|所有|すべて|未完了|全算|每次/u.test(text);
  if (choice && all) {
    if (/\b(?:due this week|vence[n]?|vencimientos?|due that week)\b|今週|その週|締切|到期/u.test(text))
      return ask('All open tasks or only those due that week?', '¿Todas las tareas pendientes o solo las que vencen esa semana?', '未完了の全件ですか、それともその週が期限のものだけですか？','要看所有未完成的工作，還是只看當週到期的？');
    if (/\b(?:selecci[oó]n|marcadas|elegidas|estas dos|selected|fixed|lista fija)(?!\p{L})|marqu[eé] un par|選(?:ん|的|好|択|了)|勾|指定|印を|2件|兩件|固定/u.test(text))
      return ask('Keep the same selected tasks or refresh all open tasks each time?', '¿Mantengo las tareas seleccionadas o actualizo la lista con todas las pendientes?', '選んだ項目だけですか、それとも毎回未完了の全件を確認しますか？','只查選定的工作，還是每次都更新所有未完成的工作？');
  }

  const beforeNoon=/\b(?:morning|ma[nñ]ana|antes o despu[eé]s del mediod[ií]a|am)\b|早上|清晨|上午|朝|午前/u.test(text);
  const afterNoon=/\b(?:evening|afternoon|tarde|despu[eé]s del mediod[ií]a|pm)\b|傍晚|晚上|下午|午後|夕方|夜/u.test(text);
  if (choice && beforeNoon && afterNoon)
    return ask('Do you mean the morning or the evening?', '¿Por la mañana o por la tarde?', '午前と午後のどちらですか？','是早上還是晚上？');
  if (choice && /\b(?:zona|huso|time ?zone|local time|hora local)\b|時區|時差|時間帯|どこの時間|どちらの時間|哪裡的時間/u.test(text))
    return ask('Which time zone should I use?', '¿Qué zona horaria quieres usar?', 'どのタイムゾーンの時刻を使いますか？','要使用哪個時區？');
  if (choice && !/\d (?:y|o) (?:las )?\d/u.test(text) && /\b(?:hora fija|la hora|qu[eé] hora|what time|which time|time (?:is )?(?:undecided|not set))\b|何時|開館時間|時間は未定|時間還沒|開門時間|幾點/u.test(text))
    return ask('What time should I check?', '¿A qué hora quieres que lo revise?', '何時に確認しますか？','要幾點查看？');
  if (choice && /\b(?:(?:el|qu[eé]) d[ií]a|which day|what day)\b|何曜日|曜日は|どの日|哪一天|哪天|星期幾/u.test(text))
    return ask('Which day should I check?', '¿Qué día quieres que lo revise?', '何曜日に確認しますか？','你要在哪一天查看？');

  if (choice) {
    if (daily && weekly)
      return ask('Every day or every week?', '¿Cada día o cada semana?', '毎日と毎週のどちらですか？','要每天還是每週查看？');
    if (daily && (once || /entre mañana y/u.test(text)))
      return ask('Just once or every day?', '¿Una sola vez o cada día?', '一度だけですか、それとも毎日ですか？','只查一次還是每天查？');
    if (weekly && once || /solo el pr[oó]ximo \w+ o todos/u.test(text))
      return ask('Should I check once or every week?', '¿Lo reviso una vez o cada semana?', '一回だけですか、それとも毎週ですか？','只查一次，還是每週都查？');
  }
}
