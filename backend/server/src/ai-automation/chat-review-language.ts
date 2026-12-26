// Only for displaying a verified review or report. The owner's prose can
// choose the wording, never a scope, a clock, a recipient or permission.
export type ChatReviewLanguage = 'en' | 'es' | 'ja' | 'zh';

export function chatReviewLanguage(owner=''):ChatReviewLanguage {
  const text=owner.normalize('NFKC').replace(/“[^”]*”|"[^"]*"|«[^»]*»|「[^」]*」|『[^』]*』|‘[^’]*’|(?<!\p{L})'[^']*'(?!\p{L})|\x60[^\x60]*\x60|https?:\/\/\S+|[^\s@]+@[^\s@]+/gu,' ').trim();
  // Prefer a direct request for the language of the answer. A mention of
  // a language in a task name, meeting title or quoted message isn't one.
  const specified=/(?:^|[.!?。！？,，、]\s*)(?:please\s+)?(?:reply|respond|answer)\s+in\s+(english|spanish|japanese|traditional chinese)\b|(?:請|请)?用(英文|日文|繁體中文|西班牙文)(?:回答|回覆)|(?:^|[。！？、\s])(英語|日本語|繁体字中国語|スペイン語)で(?:答え|返信)|(?:^|[.!?,]\s*)(?:responde|contesta) en (inglés|español|japonés|chino tradicional)\b/iu.exec(text);
  const preference=specified?.slice(1).find(Boolean)?.toLowerCase();
  if (preference) {
    if (['spanish','西班牙文','スペイン語','español'].includes(preference)) return 'es';
    if (['japanese','日文','日本語','japonés'].includes(preference)) return 'ja';
    if (['traditional chinese','繁體中文','繁体字中国語','chino tradicional'].includes(preference)) return 'zh';
    return 'en';
  }
  // English product names and short fragments are common in mixed requests.
  // A single accented name or a bare name in another script isn't enough.
  if (/[\p{Script=Hiragana}]/u.test(text) && /[をはがでにのてもかへとしすらだ]|タスク/u.test(text)) return 'ja';
  if (/[我你幫请請查列給每這这日週周明今任務务發票會議会议顯示現在點时時後還有選的]/u.test(text)
      && /\p{Script=Han}.*\p{Script=Han}/su.test(text)) return 'zh';
  if (/[¿¡]|\b(?:mu[eé]strame|ens[eé]ñame|av[ií]same|comprueba|quiero|revisa|preg[uú]ntame|conf[ií]rmalo|necesito|aclaremos|a las|a la misma|por favor|de que|si no|si .{1,32} no responde|para (?:mi|la|el)|solo esta vez)\b/iu.test(text)) return 'es';
  const words=text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const spanish=/^(?:dime|cada|tareas?|facturas?|compromisos?|reservas?|borrador|pendientes?|mañana|reunión|correo|vencidas?|ahora|primero|este|esta|estas|estos|puedes|lunes|martes|miércoles|jueves|viernes|sábados?|domingos?|mi|mis|quieres|las|los|una|solo|todas|para|hoy|qué|cómo|cuál|cuándo|cuántos|misma|hora|que|con|cuenta|del|antes|después|día|semana|yo|noches?|avisos?|proyectos?)$/u;
  if (words.filter(word=>spanish.test(word)).length>=2) return 'es';
  return 'en';
}

export const reviewWords=(lang:ChatReviewLanguage)=>(en:string,es:string,ja:string,zh:string)=>({en,es,ja,zh})[lang];

// An invalid proposal must stay invalid. These messages describe the
// missing choice or permission without echoing unverified model fields.
export function reviewProblems(owner?:string) {
  const say=reviewWords(chatReviewLanguage(owner));
  return {
    unverified:say('I couldn’t verify one request. Nothing was scheduled. Choose one action in Automation.',
      'No pude verificar una sola acción. No se ha programado nada. Elige una acción en Automatización.',
      '依頼を1件に絞って確認できませんでした。まだ予約していません。自動化で操作を1つ選んでください。',
      '無法核對單一請求。尚未排程。請在自動化中選擇一個動作。'),
    unavailable:say('This check is unavailable. Check the source and its read permissions in Settings. Nothing was scheduled.',
      'Esta comprobación no está disponible. Revisa la fuente y los permisos de lectura en Ajustes. No se ha programado nada.',
      'この確認は利用できません。設定でデータ元と読み取り権限を確認してください。まだ予約していません。',
      '目前無法檢查。請在設定中確認資料來源和讀取權限。尚未排程。'),
    book:say('Invoice Book is unavailable. Check the connection and invoice read permissions in Settings. Nothing was scheduled.',
      'Invoice Book no está disponible. Revisa la conexión y los permisos de lectura de facturas en Ajustes. No se ha programado nada.',
      'Invoice Book を利用できません。設定で接続と請求書の読み取り権限を確認してください。まだ予約していません。',
      '無法使用 Invoice Book。請在設定中確認連線和發票讀取權限。尚未排程。'),
    meeting:say('Which meeting has the notes? Select one available meeting with a title. Nothing has been scheduled.',
      '¿A qué reunión pertenecen las notas? Elige una reunión disponible con título. No se ha programado nada.',
      'どの会議のメモですか？タイトルのある会議を1件選んでください。まだ予約していません。',
      '這是哪場會議的筆記？請選擇一場可以開啟且有標題的會議。尚未排程。'),
    delay:say('How many minutes after this meeting ends should I check its notes? Nothing has been scheduled.',
      '¿Cuántos minutos después de terminar la reunión debo revisar las notas? No se ha programado nada.',
      '会議の終了から何分後にメモを確認しますか？まだ予約していません。',
      '會議結束幾分鐘後要檢查筆記？尚未排程。'),
    weekday:say('I couldn’t match the day in that review. Which weekday should I use for the weekly check? Nothing has been scheduled.',
      'El día de la propuesta no coincide. ¿Qué día de la semana prefieres? No se ha programado nada.',
      '曜日が一致しません。毎週何曜日に確認しますか？まだ予約していません。',
      '提案中的星期不符。每週要在星期幾檢查？尚未排程。'),
    once:say('What date and time should I use for this one check? Nothing has been scheduled.',
      '¿Qué fecha y hora quieres para esta única comprobación? No se ha programado nada.',
      '今回だけの確認にはどの日時を使いますか？まだ予約していません。',
      '這一次要在哪一天、幾點檢查？尚未排程。'),
    details:say('What would you like me to check, and when? Nothing has been scheduled.',
      '¿Qué quieres comprobar y cuándo? No se ha programado nada.',
      '何をいつ確認しますか？まだ予約していません。','要檢查什麼？何時檢查？尚未排程。'),
    list:say('I couldn’t verify your current task list.','No pude verificar tu lista actual de tareas.',
      '現在のタスクリストを確認できませんでした。','無法核對目前的任務清單。'),
  };
}
