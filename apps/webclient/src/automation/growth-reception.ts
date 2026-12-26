import { zoneOffsetMsAt, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import type { FlowCall } from './flow-model.js';
import { button, when } from './growth-setup.js';

export function formSetup(v:GrowthView,p:GrowthProfile) {
  const form=v.daily!.form;
  return `<details${v.forms?' open':''}><summary>Reception · ${form?'one form connected':'optional'}</summary>
    <p>Count new submissions to one public intake form after approval creates a record. Performance checks keep up to 500 references for 31 days. Answers and contact details stay in Reception.</p>
    ${form?`<p>Form ${e(form.endpoint.slice(0,8))} · since ${e(when(form.since,p.zone))}</p>
      ${form.unavailable?'Check access to this form.':''}
      ${button('disconnect','Disconnect and remove references')}`:
      v.forms?.length?`<label>Intake form<select name="endpoint">${v.forms.map(f=>`<option value="${e(f.id)}">${e(f.name)} · ${e(f.id.slice(0,8))}</option>`).join('')}</select></label>
        ${button('connect','Count new submissions')}`:
      v.forms?'<p>No active intake forms. You can still record results manually.</p>':button('forms','Choose a form')}
    </details>`;
}

export function receipts(v:GrowthView,p:GrowthProfile) {
  const d=v.daily!,form=d.form;
  if(!form) return '';
  if(form.unavailable) return '<p>Reception unavailable. Check the connected form in Setup.</p>';
  const actions=d.results?.filter(r=>r.kind==='action')??[];
  return `<section><h3>Reception · observed submissions</h3>
    <p>Each submission starts unassigned. Assign it only if you know the source. This does not mark it as an inquiry.</p>
    <p>${d.reports.map(report=>report.days+' days · '+form.receipts.filter(row=>new Date(row.at+zoneOffsetMsAt(row.at,p.zone)).toISOString().slice(0,10)>=report.since).length).join(' / ')}
    ${form.truncated?' · Only the latest 500 are shown.':''}</p>
    ${form.receipts.map((row,i)=>`<details><summary>${e(when(row.at,p.zone))} · ${row.work?'Assigned by you':'Unassigned'}</summary>
      ${button('receipt/'+i,'Open Reception record')}
      ${actions.length?`<label>Which action led to this?<select name="attribute-${i}">
        <option value="">Unassigned</option>${actions.map(a=>`<option value="${e(a.work!)}"${row.work===a.work?' selected':''}>${e(a.date)} · ${e(a.note)}</option>`).join('')}
        </select></label>${button('attribute/'+i,'Save attribution')}`:''}</details>`).join('')}
  </section>`;
}

/** Open via Reception's own gated read. Keep answers out of the Growth model and history. */
export async function openRecord(parent:HTMLDialogElement,call:FlowCall,id:string,endpoint:string) {
  const data=await call('reception.record.open',{record_id:id});
  if(!parent.open) return;
  if(data.record.kind!=='intake_form'||data.record.endpoint_id!==endpoint||data.record.record_id!==id)
    throw new Error('Reopen this submission from Reception.');
  const dialog=parent.ownerDocument.createElement('dialog');
  dialog.className='growth-dialog';
  dialog.innerHTML=`<header><h2>Reception record</h2><button type="button">Close</button></header>
    <section><h3>${e(data.form_name??'Intake form')}</h3>
      <dl>${data.answers.map(a=>`<dt>${e(a.label)}</dt><dd>${e(a.value)}</dd>`).join('')}</dl>
      <a href="${e(serializeShellRoute('reception','records'))}">View Reception records</a></section>`;
  parent.append(dialog);
  dialog.querySelector('button')!.onclick=()=>dialog.close();
  dialog.querySelector('a')!.onclick=()=>{dialog.close();parent.close();};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.showModal();
}
