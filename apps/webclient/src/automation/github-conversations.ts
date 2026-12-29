import {
  calendarWallClockCandidates, calendarWallClockValue, conversationLabels, githubActivityOnly, githubDiscussionProject,
  type ConversationChange, type GithubCommand, type GithubMessage,
  type GithubThread, type GithubView,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import type { FlowCall } from './flow-model.js';

const events: Record<GithubMessage['action'],string> = {
  opened:'Opened', edited:'Edited', reopened:'Reopened', closed:'Closed', answered:'Marked as answered',
  unanswered:'Answer removed', deleted:'Deleted', comment:'Commented', comment_edited:'Comment edited',
  comment_deleted:'Comment deleted',
};
const date = (at:number,zone:string) => e(formatClientDateTime(at,{timeZone:zone}));
const button = (action:string,label:string) =>
  `<button type="button" data-action="${action}">${label}</button>`;

// Use the same repository, conversation and (when present) comment as the event.
// Excerpts and notes are always text. They never supply links or images.
function githubLink(item:GithubMessage) {
  const project=githubDiscussionProject(item.project);
  if(!project || !Number.isSafeInteger(item.number) || item.number<1) return '';
  const issue=item.kind==='issue';
  const base=`https://github.com/${project}/${issue?'issues':'discussions'}/${item.number}`;
  const url=item.url.toLowerCase();
  if(url!==base) {
    const id=item.commentId;
    if(!id || !Number.isSafeInteger(id) || id<1 || url!==base+(issue?'#issuecomment-':'#discussioncomment-')+id) return '';
  }
  return `<a href="${e(item.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Open on GitHub ↗</a>`;
}

function next(change:ConversationChange,zone:string) {
  return e(conversationLabels[change.state]) + (change.tag?' · Release '+e(change.tag):'') +
    (change.due!==undefined?' · '+date(change.due,zone):'');
}

function activity(thread:GithubThread,zone:string,now:number) {
  const pending=thread.forReview?thread:thread.recent?.find(m=>m.forReview);
  const reason=pending?.action==='comment'?'New reply':'New activity';
  const reasons=[
    pending && (pending!==thread || thread.updated!==undefined) && reason+' · '+sender(pending)+' · '+date(pending.at,zone),
    !pending && thread.updated!==undefined && 'New activity · '+date(thread.updated,zone),
    thread.released!==undefined && 'Released · '+e(thread.tag??'')+' · '+date(thread.released,zone),
    thread.due!==undefined && thread.due<=now && 'Follow-up due',
  ].filter(Boolean);
  return reasons.length?`<span class="activity">${reasons.join(' · ')}</span>`:'';
}

const subject = (item:GithubMessage) =>
  `${e(item.project)} · ${item.kind==='issue'?'Issue':'Discussion'} #${item.number}`;
function sender(item:GithubMessage) {
  const name=item.author?'@'+e(item.author):'Sender unknown';
  if (item.actor==='owner') return 'Your account · '+name;
  if (item.actor==='bot') return 'Bot · '+name;
  if (item.actor==='unknown' && item.author) return name+' · Identity uncertain';
  return name;
}
const byline = (item:GithubMessage,zone:string) =>
  `${e(events[item.action])} · ${sender(item)} · ${date(item.at,zone)}`;

function accounts(logins:string[]) {
  return `<details><summary>Your GitHub accounts${logins.length?' · '+logins.length:''}</summary>
    <form data-identities>
      <p>Enter only usernames you use. Future updates from these accounts and identified bots stay in the history
        without asking you to reply. Dates and release reminders still apply.</p>
      <label>GitHub usernames<textarea name="logins" rows="2" autocomplete="off" autocapitalize="none"
        spellcheck="false" placeholder="alex, alex-work" aria-describedby="github-user-help">${e(logins.join('\n'))}</textarea></label>
      <small id="github-user-help">Up to 10, one per line or separated by commas. Leave blank to remove them.
        This private setting applies to all connected repositories.</small>
      <div class="row"><button type="submit" class="primary">Save usernames</button></div>
    </form>
  </details>`;
}

export function githubInbox(view:GithubView,zone:string) {
  const {threads,installed,now}=view;
  const row=(t:GithubThread)=>`<button type="button" class="thread" data-thread="${e(t.id)}">
    <span class="between"><small>${subject(t)}</small><span class="state">${githubActivityOnly(t)?'Activity only':next(t,zone)}</span></span>
    <strong>${e(t.title)}</strong>
    <small>${byline(t,zone)}</small>
    ${activity(t,zone,now)}
  </button>`;
  const group=(label:string,items:GithubThread[])=>items.length?
    `<section><h3>${label} · ${items.length}</h3>${items.map(row).join('')}</section>`:'';
  const ready=threads.filter(t=>t.ready);
  const quiet=threads.filter(githubActivityOnly);
  const later=threads.filter(t=>!t.ready && t.state!=='resolved' && !githubActivityOnly(t));
  const resolved=threads.filter(t=>!t.ready && t.state==='resolved');
  return `<div class="between"><p>Private follow-ups in Recued. Nothing is posted to GitHub.</p>${button('refresh','Refresh')}</div>
    ${!installed?'<p class="notice">Install the GitHub Conversations pack to receive new activity from a repository you manage.</p>':''}
    ${view.ownLogins?accounts(view.ownLogins):''}
    ${installed&&!threads.length?'<section class="panel"><h3>No conversations yet</h3><p>Connect your repository webhook and enable Track GitHub conversations. New issue and Discussion activity will appear here.</p></section>':''}
    ${group('Needs attention',ready)}
    ${group('Following',later)}
    ${quiet.length?`<details><summary>Activity only · ${quiet.length}</summary>${quiet.map(row).join('')}</details>`:''}
    ${resolved.length?`<details><summary>Resolved · ${resolved.length}</summary>${resolved.map(row).join('')}</details>`:''}
    ${threads.length || view.ownLogins?.length?`<footer>${button('clear','Clear saved conversations')}</footer>`:''}`;
}

export function githubFollowUp(data:FormData,zone:string,now:number):ConversationChange {
  const field=(key:string)=>String(data.get(key)??'').trim();
  const state=field('state');
  if(state!=='needs_reply' && state!=='waiting' && state!=='promised') throw Error('Choose the next step.');
  const note=field('note');
  if(note.length>600) throw Error('Use up to 600 characters for the note.');
  const change:ConversationChange={state,...(note && {note})};
  if(state==='needs_reply') return change;
  if(state==='promised') {
    if(!note) throw Error('Write down what you promised.');
    if(field('when')==='tag') {
      const tag=field('tag');
      if(!tag || tag.length>128 || /[\s\u0000-\u001f\u007f]/u.test(tag)) throw Error('Enter an exact release tag without spaces.');
      return {...change,tag};
    }
  }
  const due=field('due');
  if(state==='waiting' && !due) return change;
  const choices=calendarWallClockCandidates(due,zone);
  if(!choices.length) throw Error('Choose a valid date and time in '+zone+'.');
  if(choices.length>1) throw Error('That time occurs twice in '+zone+'. Choose another time.');
  if(choices[0]!<=now) throw Error('Choose a future date and time.');
  return {...change,due:choices[0]!};
}

function editor(thread:GithubThread,zone:string) {
  if(thread.state==='resolved') return `<div class="row">${button('reopen','Reopen for reply')}</div>`;
  const value=thread.due===undefined?'':calendarWallClockValue(thread.due,zone);
  return `<form class="panel">
    <h3>Your follow-up</h3>
    <div class="columns">
      <label>Next step<select name="state">
        ${(['needs_reply','waiting','promised'] as const).map(state=>
          `<option value="${state}"${thread.state===state?' selected':''}>${e(conversationLabels[state])}</option>`).join('')}
      </select></label>
      <label>Follow up on<select name="when">
        <option value="date">Date and time</option>
        <option value="tag"${thread.tag?' selected':''}>Release tag</option>
      </select></label>
    </div>
    <label>Follow-up date and time · ${e(zone)}<input type="datetime-local" name="due" value="${e(value)}"></label>
    <label>Exact release tag<input name="tag" maxlength="128" autocomplete="off" placeholder="v2.1.0" value="${e(thread.tag??'')}"></label>
    <label>Private note<textarea name="note" maxlength="600" rows="3">${e(thread.note??'')}</textarea></label>
    <small data-help></small>
    <div class="row"><button type="submit" class="primary">Save follow-up</button>${button('resolve','Resolve in Recued')}</div>
  </form>`;
}

function syncEditor(form:HTMLFormElement) {
  const field=(name:string)=>form.querySelector<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('[name="'+name+'"]')!;
  const show=(name:string,visible:boolean,required=false)=>{
    const input=field(name);
    input.closest('label')!.hidden=input.disabled=!visible;
    input.required=visible && required;
  };
  const state=field('state').value;
  const promise=state==='promised';
  const release=promise && field('when').value==='tag';
  show('when',promise);
  show('due',state==='waiting' || (promise && !release),promise);
  show('tag',release,true);
  show('note',true,promise);
  form.querySelector<HTMLElement>('[data-help]')!.textContent=promise
    ? release ? 'Write what you promised. A matching published release brings this back for review.'
      : 'Write what you promised and choose when to follow up.'
    : state==='waiting' ? 'Choose a reminder or leave the date blank to wait for an incoming reply.'
      : 'Reply on GitHub. This note stays in Recued.';
}

export function githubThreadContent(thread:GithubThread,zone:string,now:number) {
  const older=thread.recent;
  return `<div class="between">${button('back','All conversations')}${githubLink(thread)}</div>
    <section>
      <small>${subject(thread)}</small>
      <h3>${e(thread.title)}</h3>
      <small>${byline(thread,zone)}</small>
      ${thread.excerpt?`<p class="excerpt" dir="auto">${e(thread.excerpt)}</p>`:''}
      ${older?.length?`<details${older.some(m=>m.forReview)?' open':''}><summary>Earlier activity · ${older.length}</summary>${older.map(item=>`<article>
        ${item.forReview?'<strong class="activity">For review</strong>':''}
        <small>${byline(item,zone)}</small>
        ${item.title!==thread.title?`<strong>${e(item.title)}</strong>`:''}
        ${item.excerpt?`<p class="excerpt" dir="auto">${e(item.excerpt)}</p>`:''}${githubLink(item)}
      </article>`).join('')}</details>`:''}
    </section>
    <section class="notice">
      <strong>${githubActivityOnly(thread)?'Activity only · No follow-up set':next(thread,zone)}</strong>${activity(thread,zone,now)}
      ${thread.note?`<p class="excerpt" dir="auto">${e(thread.note)}</p>`:''}
    </section>
    ${editor(thread,zone)}
    ${thread.history.length?`<details><summary>Recent decisions · ${thread.history.length}</summary>
      ${thread.history.map(change=>`<article><small>${date(change.at,zone)}</small>
        <strong>${next(change,zone)}</strong>
        ${change.note?`<p class="excerpt" dir="auto">${e(change.note)}</p>`:''}</article>`).join('')}
    </details>`:''}
    <small>Changes stay in Recued. They do not post replies, close issues or mark GitHub notifications as read.</small>`;
}

const styles=`
.github-review {width:min(720px,calc(100vw - 20px));max-width:none;max-height:calc(100dvh - 24px);
 padding:0;color:var(--fg);font:inherit;font-size:14px;line-height:1.5;overflow-wrap:anywhere;
 background:var(--surface);border:1px solid var(--border);border-radius:18px;box-shadow:0 16px 80px #0003;
 overscroll-behavior:contain;scroll-padding-top:78px}
.github-review::backdrop {background:#14203580}
.github-review * {box-sizing:border-box;min-width:0;max-width:100%}
.github-review :is([hidden],[role=alert]:empty,[role=status]:empty) {display:none!important}
.github-review :is(h2,h3,p) {margin:0}
.github-review h2 {font-size:1.3em;line-height:1.25;letter-spacing:-.02em}
.github-review h3 {font-size:1.13em}
.github-review small {font-size:13px}
.github-review :is(header,.row,.between) {display:flex;align-items:center;gap:8px}
.github-review :is(.row,.between) {flex-wrap:wrap}
.github-review :is(header,.between) {justify-content:space-between}
.github-review header {position:sticky;top:0;z-index:1;background:var(--surface);border-bottom:1px solid var(--border);
 padding:10px clamp(12px,3vw,22px)}
.github-review :is(.inbox,section,article,.panel,.notice,.columns,label,.thread,form) {display:grid;gap:10px}
.github-review .inbox {padding:clamp(12px,3vw,22px);gap:16px}
.github-review :is(.panel,.notice,.thread,details) {padding:14px;border:1px solid var(--border);border-radius:13px}
.github-review .notice {background:var(--accent-weak);gap:5px}
.github-review .activity {font-weight:600;color:var(--accent)}
.github-review .state {border-radius:6px;background:var(--surface-sunk);padding:3px 8px;font-weight:550}
.github-review .excerpt {white-space:pre-wrap;max-height:30dvh;overflow:auto}
.github-review article {gap:5px;border-top:1px solid var(--border);padding-block:10px}
.github-review details>*+* {margin-top:10px}
.github-review .columns {grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
.github-review label {font-weight:550;gap:4px}
.github-review :is(button,input,select,textarea) {padding:9px 12px;border:1px solid var(--border-strong);
 border-radius:9px;background:var(--surface);font:inherit;color:inherit;min-height:42px}
.github-review :is(input,select,textarea) {font-weight:400;font-size:16px;width:100%}
.github-review textarea {resize:vertical}
.github-review :is(button,summary) {cursor:pointer;font-weight:550;white-space:normal}
.github-review button.thread {width:100%;text-align:start;font-weight:400;gap:5px}
.github-review .thread strong {font-size:1.1em}
.github-review :is(button:hover,.primary) {border-color:var(--accent);background:var(--accent-weak)}
.github-review a {color:var(--accent);font-weight:600}
.github-review :focus-visible {outline:2px solid var(--accent);outline-offset:2px}
.github-review :is([role=alert],[role=status]) {padding:12px;margin:10px;border-inline-start:3px solid var(--accent)}
.github-review [role=alert] {border-color:var(--danger)}
`;

export function openGithub(doc:Document,call:FlowCall,zone:string,at:number,onClose:()=>void) {
  const dialog=doc.createElement('dialog');
  dialog.className='github-review';
  dialog.setAttribute('aria-labelledby','github-review-title');
  dialog.innerHTML=`<style>${styles}</style>
    <header><h2 id="github-review-title" tabindex="-1">GitHub Conversations</h2>${button('close','Close')}</header>
    <div role="alert" tabindex="-1"></div><div role="status"></div><div class="inbox"></div>`;
  doc.body.appendChild(dialog);
  const content=dialog.querySelector<HTMLElement>('.inbox')!;
  const alert=dialog.querySelector<HTMLElement>('[role=alert]')!;
  const status=dialog.querySelector<HTMLElement>('[role=status]')!;
  let view:GithubView|undefined;
  let current:GithubThread|undefined;
  let busy=false, dirty=false;
  let offset=at-Date.now();
  const confirm=(message:string)=>doc.defaultView?.confirm(message)===true;
  const canLeave=()=>!dirty || confirm(current?'Discard unsaved changes to this follow-up?':'Discard unsaved GitHub usernames?');

  function render(message='',backTo?:string) {
    dirty=false;
    alert.textContent='';
    status.textContent=message;
    content.innerHTML=current?githubThreadContent(current,zone,Date.now()+offset):githubInbox(view!,zone);
    const form=content.querySelector('form');
    if(current && form) syncEditor(form);
    const back=backTo && [...content.querySelectorAll<HTMLButtonElement>('[data-thread]')].find(b=>b.dataset.thread===backTo);
    if(back) {
      const details=back.closest('details');
      if(details) details.open=true;
      back.focus();
    } else {
      dialog.scrollTop=0;
      dialog.querySelector('h2')!.focus();
    }
  }

  function failure(error:unknown,reload:boolean) {
    alert.textContent=error instanceof Error?error.message:'Could not reach Recued.';
    if(reload) alert.insertAdjacentHTML('beforeend',' '+button('refresh','Reload'));
    alert.focus();
  }

  async function request(command:GithubCommand) {
    if(busy || !dialog.open) return;
    busy=true;
    content.inert=true;
    content.setAttribute('aria-busy','true');
    alert.textContent='';
    status.textContent=command.action==='get'?'Loading conversations…':'Saving…';
    try {
      const result=await call('ai_automation.request.github',command,{replay:false});
      if(!dialog.open) return;
      view=result;
      offset=result.now-Date.now();
      current=result.threads.find(t=>t.id===current?.id);
      render(command.action==='change'?'Follow-up saved in Recued.':
        command.action==='identities'?'GitHub usernames saved for future updates.':
        command.action==='clear'?'Saved conversations and usernames cleared.':'');
    } catch(error) {
      if(!dialog.open) return;
      status.textContent='';
      failure(error,true);
    } finally {
      content.inert=false;
      content.removeAttribute('aria-busy');
      busy=false;
    }
  }

  function change(decision:ConversationChange) {
    if(current && view) void request({action:'change',revision:view.revision,id:current.id,change:decision});
  }

  dialog.addEventListener('click',event=>{
    const target=(event.target as Element).closest('button');
    if(!target || !dialog.open) return;
    const {action,thread}=target.dataset;
    if(action==='close') {
      if(canLeave()) dialog.close();
      return;
    }
    if(busy) return;
    if(action==='refresh') {
      if(canLeave()) void request({action:'get'});
    } else if(thread && view && canLeave()) {
      current=view.threads.find(t=>t.id===thread);
      render();
    } else if(action==='back' && current && canLeave()) {
      const backTo=current.id;
      current=undefined;
      render('',backTo);
    } else if(action==='resolve' && canLeave()) {
      change({state:'resolved'});
    } else if(action==='reopen') {
      change({state:'needs_reply'});
    } else if(action==='clear' && view && confirm('Clear all saved conversations, notes, promises and GitHub usernames from Recued? Nothing on GitHub will change.')) {
      void request({action:'clear',revision:view.revision});
    }
  });
  content.addEventListener('input',()=>{dirty=true;});
  content.addEventListener('change',event=>{
    const form=(event.target as Element).closest('form');
    if(current && form) syncEditor(form);
  });
  dialog.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy || !view) return;
    const form=content.querySelector('form');
    if(!form) return;
    try {
      const data=new FormData(form);
      if(current) change(githubFollowUp(data,zone,Date.now()+offset));
      else if(form.hasAttribute('data-identities')) {
        const logins=String(data.get('logins')??'').split(/[,\r\n]/).map(name=>name.trim()).filter(Boolean);
        void request({action:'identities',revision:view.revision,logins});
      }
    } catch(error) { failure(error,false); }
  });
  dialog.addEventListener('cancel',event=>{if(!canLeave()) event.preventDefault();});
  dialog.addEventListener('close',()=>{dialog.remove();onClose();},{once:true});
  dialog.showModal();
  void request({action:'get'});
  return dialog;
}
