import {
  growthFollowLimit, type GrowthDaily, type GrowthFollowChange, type GrowthFollowEntry,
  type GrowthFollowView, type GrowthView,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { button, when } from './growth-setup.js';

type Row = GrowthFollowView['items'][number];

function selection(d:GrowthDaily,selected:string) {
  const note=d.follow?.find(n=>n.id===selected);
  const row=d.followView?.items.find(item=>item.work===(note?.work??selected));
  return {row,note};
}

function editor(d:GrowthDaily,zone:string,note?:GrowthFollowEntry) {
  const completed=note?.done!==undefined;
  return `<label>What did they ask next?
    <textarea name="follow-question" maxlength="350" rows="2">${e(note?.question??'')}</textarea></label>
    <label>What will you follow up on?
    <textarea name="follow-next" maxlength="350" rows="2">${e(note?.next??'')}</textarea></label>
    ${completed?'<p>This changes the note and keeps the follow-up complete.</p>':
      `<label>Follow up on
        <input name="follow-date" type="date" value="${e(note?.date??'')}"${!note||note.date>=d.today?' min="'+e(d.today)+'"':''}></label>
      <small>Choose today or a day in the next 90 days (${e(zone)}). The reminder appears here.</small>`}
    <div class="growth-row">${button('save-follow/save',note?'Save correction':'Save follow-up',true)}
      ${button('follow','Cancel')}</div>`;
}

function entry(n:GrowthFollowEntry,row:Row,zone:string) {
  const open=row.open===n.id;
  const status=n.done!==undefined?'Completed · '+when(n.done,zone):
    open?(row.due?'Due now':'Follow up')+' · '+n.date:'Reminder off';
  return `<div class="growth-note">
    <strong>${e(status)}</strong>
    <p>They asked · ${e(n.question)}</p><p>My next step · ${e(n.next)}</p>
    <small>Recorded ${e(when(n.recorded,zone))}</small>
    <div class="growth-row">
      ${open?button('save-follow/done-'+n.id,'Complete follow-up',true):''}
      ${row.reply===n.reply?button('follow/'+n.id,'Correct follow-up'):''}
      ${button('save-follow/remove-'+n.id,'Remove note')}
    </div></div>`;
}

export function render(v:GrowthView,selected:string) {
  const d=v.daily, view=d?.followView;
  if(!d || !view || !v.profile) return '';
  const zone=v.profile.zone;
  const {row,note}=selection(d,selected);
  // A contribution opens its current exchange. Only a note ID requests a correction.
  const editing=row?.reply && (note?note.reply===row.reply:!row.open);
  const card=(item:Row)=>{
    const w=d.work.find(work=>work.id===item.work)!;
    const c=v.cases.find(c=>c.id===w.cases[0])??d.archive?.find(c=>c.id===w.cases[0]);
    const reply=d.results?.find(r=>r.id===item.reply);
    const notes=d.follow?.filter(n=>n.work===w.id)??[];
    const recent=c?.events.find(event=>event.kind==='result');
    const title=c?.title??d.ideas?.find(i=>i.id===w.idea)?.question;
    return `<section>
      <h4>${e(w.route!.name)}${title?' · '+e(title):''}</h4>
      ${reply?`<p>First relevant reply · ${e(reply.date)} · ${e(reply.note)}</p>`:
        '<p>This conversation is no longer available for follow-up. Its notes stay private.</p>'}
      ${editing?`${recent?'<p>Latest case note · '+e(recent.note)+'</p>':''}${editor(d,zone,note)}`:`
        ${notes[0]?entry(notes[0],item,zone):''}
        ${notes.length>1?`<details><summary>Earlier exchanges · ${notes.length-1}</summary>
          ${notes.slice(1).map(n=>entry(n,item,zone)).join('')}</details>`:''}
        <div class="growth-row">
          ${reply&&!item.open&&(d.follow?.length??0)<growthFollowLimit?button('follow/'+w.id,'Add next exchange'):''}
          ${button('work/'+w.id,'Open contribution')}
        </div>`}
    </section>`;
  };
  return `<h3>Private follow-ups</h3>
    <p>Keep later questions with the same conversation. Only the first relevant reply counts. Nothing is sent.</p>
    ${(d.follow?.length??0)>=growthFollowLimit?'<p>Remove an old note to make room for another exchange.</p>':''}
    ${row?card(row)+(editing?'':button('follow','All follow-ups')):view.items.map(card).join('')||
      '<p>Record a relevant reply on an open, posted contribution to start a follow-up.</p>'}`;
}

export function read(action:string,root:HTMLElement,v:GrowthView,selected:string):GrowthFollowChange|undefined {
  const d=v.daily;
  if(!d?.followView) return;
  if(action==='save') {
    const {row,note}=selection(d,selected);
    if(!row?.reply) return;
    const value=(name:string)=>root.querySelector<HTMLInputElement|HTMLTextAreaElement>('[name="follow-'+name+'"]')!.value.trim();
    return {kind:'save',work:row.work,...(note && {corrects:note.id}),question:value('question'),next:value('next'),
      date:note?.done!==undefined?note.date:value('date')};
  }
  const note=d.follow?.find(n=>action==='done-'+n.id||action==='remove-'+n.id);
  if(!note) return;
  if(action.startsWith('done-')) return {kind:'done',work:note.work,id:note.id};
  if(root.ownerDocument.defaultView?.confirm('Remove this private note and its reminder? The recorded reply stays.'))
    return {kind:'remove',work:note.work,id:note.id};
}
