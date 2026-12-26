import type { AutomationTaskScope } from '@recued/contracts';

type Filter=AutomationTaskScope['kind']|'ask';
const answers={
  en:{
    open:'It would check all open Recued tasks each time. New tasks join the list and completed tasks drop out.',
    due_week:'It would check open Recued tasks due that week, Monday through Sunday.',
    selected:'It would check only the tasks you select. New tasks wouldn’t join the list automatically.',
    ask:'Which tasks should the check include? You can choose a fixed list or a list that updates each time.',
    off:'This check stays off until you confirm it.',
    unavailable:'I can’t verify a pending task review here. Open the check in Automation to see its current settings. Nothing changed.',
  },
  es:{
    open:'En cada revisión se incluirían todas las tareas abiertas de Recued. Se añadirían las nuevas y se quitarían las completadas.',
    due_week:'Se revisarían las tareas abiertas de Recued que vencen esa semana, de lunes a domingo.',
    selected:'Solo se revisarían las tareas seleccionadas. Las nuevas quedarían fuera de la lista.',
    ask:'¿Qué tareas quieres incluir? Puedes elegir una lista fija o una que se actualice cada vez.',
    off:'La revisión seguirá desactivada hasta que la confirmes.',
    unavailable:'No puedo verificar una revisión pendiente aquí. Abre Automatización para ver la configuración actual. Nada ha cambiado.',
  },
  ja:{
    open:'毎回、Recued の未完了のタスクをすべて確認します。新しいタスクは加わり、完了したタスクは外れます。',
    due_week:'その週の月曜日から日曜日までに期限を迎える Recued の未完了のタスクが対象です。',
    selected:'選択したタスクだけが対象です。新しいタスクは加わりません。',
    ask:'どのタスクを対象にしますか？固定のリストか、毎回更新するリストを選べます。',
    off:'承認するまで、この確認はオフのままです。',
    unavailable:'保留中の確認案を確認できません。自動化で現在の設定を確認してください。何も変更していません。',
  },
  hant:{
    open:'每次都會檢查 Recued 裡所有未完成的任務。新任務會加入清單，已完成的任務會移出。',
    due_week:'只會檢查 Recued 裡當週週一到週日到期且未完成的任務。',
    selected:'只會檢查你選取的任務。新任務不會自動加入。',
    ask:'要檢查哪些任務？你可以選擇固定清單或每次更新的清單。',
    off:'在你確認前，這項檢查會保持關閉。',
    unavailable:'我無法核實待確認的任務檢查。請到「自動化」查看目前的設定。沒有做任何變更。',
  },
  hans:{
    open:'每次都会检查 Recued 里所有未完成的任务。新任务会加入清单，已完成的任务会移出。',
    due_week:'只会检查 Recued 里当周周一到周日到期且未完成的任务。',
    selected:'只会检查你选中的任务。新任务不会自动加入。',
    ask:'要检查哪些任务？你可以选择固定清单或每次更新的清单。',
    off:'在你确认前，这项检查会保持关闭。',
    unavailable:'我无法核实待确认的任务检查。请到“自动化”查看当前设置。没有做任何更改。',
  },
} as const;

// Match the whole turn. A lookup now, an edit or a quotation must keep
// its own meaning. Never infer a saved filter from the text of a reply.
export function taskReviewQuestion(owner:string,scope?:()=>Filter|undefined) {
  const parts=owner.normalize('NFKC').toLowerCase().split(/[¿?。!.,;、\n]+| [—–-] /u)
    .map(s=>s.trim().replace(/\s+/gu,' ').replace(/^please | please$/gu,'')).filter(Boolean);
  let language:keyof typeof answers|undefined,hold=false;
  for(const part of parts){
    if (/^(?:on second thought|actually|please|thanks|por favor)$/u.test(part)) continue;
    if (/^(?:(?:don['’]t|do not) (?:turn (?:it|this|that) on|(?:activate|enable|start) (?:it|this|that))|(?:keep|leave) (?:it|this|that) off)(?: for now| yet)?$/u.test(part)
      || /^no (?:lo|la) (?:actives|inicies)$|^(?:請|请)?(?:不要|別|别)[啟启]用$|^有効にしないで(?:ください)?$/u.test(part)){
      hold=true;
      continue;
    }
    if(language) return;
    if (/^(?:what|which tasks|what tasks) (?:would|does|will) (?:it|this|that|(?:this|that|the) (?:task )?(?:check|review|automation)) (?:include|cover|check)$/u.test(part)
      || /^(?:which tasks (?:are|would be)|what(?: is|['’]s| would be)) included$/u.test(part)) language='en';
    else if (/^qu[eé] (?:tareas )?incluir[ií]a (?:esto|eso|esta revisi[oó]n)$/u.test(part)) language='es';
    else if (/^どのタスクが含まれますか$/u.test(part)) language='ja';
    else if (/^[這这那][會会]?包含哪些(?:任務|任务)$/u.test(part)) language=/[這會務]/u.test(part)?'hant':'hans';
    else return;
  }
  if (!language) return;
  const words=answers[language];
  const read=()=>{try{return scope?.();}catch{return undefined;}};
  const initial=read();
  if (!initial && !hold && !/\b(?:task check|review|automation)\b/iu.test(owner)) return;
  // The owner can edit, approve or discard in another client while Chat
  // is answering. Recheck the same message before describing the filter.
  return ()=>{
    const current=initial && read();
    if (!current) return words.unavailable;
    return words[current]+(language==='en'||language==='es'?' ':'')+words.off;
  };
}
