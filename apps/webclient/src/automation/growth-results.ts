import { growthResults, type GrowthDaily, type GrowthProfile, type GrowthResult, type GrowthWork } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { external } from './growth-daily.js';
import { button, when } from './growth-setup.js';

function entry(d:GrowthDaily,row:GrowthResult) {
  const action=d.results?.find(e=>e.work===row.work && e.kind==='action');
  return `<p><strong>${e(row.metric??growthResults[row.kind])}</strong> · ${e(row.date)}
    ${action&&action!==row?' · Action on '+e(action.date):''} · ${e(row.note)}
    ${row.url?external(row.url,'Evidence'):''}</p>`;
}
export function resultEditor(d:GrowthDaily,w?:GrowthWork,existing?:GrowthResult) {
  const action=d.results?.some(e=>e.work===w?.id && e.kind==='action');
  const metric=existing?.metric??(d.progress?.kind==='milestone'?d.progress.label:undefined);
  const options=Object.entries(growthResults).filter(([k])=>k!=='milestone'||!!metric).filter(([k])=>!w?['inquiry','reply','placement','invitation'].includes(k):
    existing?.kind==='action'?k==='action':!action?(k==='action'||k==='pending'):k!=='action'&&k!=='pending');
  return `<section><h3>${existing?'Correct result':w?'Record what happened':'Record an unassigned result'}</h3>
    <p>${w?e(w.route!.name)+' · ':''}Only record what you observed. Saving here won’t send or publish anything.
    ${!action&&w?'Marking an action keeps the reviewed version and sets a reminder. For an uncertain send, check the original service.':''}</p>
    <label>Result<select name="result-kind">${options.map(([k,name])=>`<option value="${e(k)}"${k===existing?.kind?' selected':''}>${e(k==='milestone'?metric!:name)}</option>`).join('')}</select></label>
    <label>Date<input type="date" name="result-date" value="${e(existing?.date??d.today)}" max="${e(d.today)}"></label>
    <label>Short note<textarea name="result-note" maxlength="350">${e(existing?.note??'')}</textarea></label>
    <label>Public link · optional<input type="url" name="result-url" maxlength="500" value="${e(existing?.url??'')}"></label>
    ${button('save-result',existing?'Save correction':'Save result',true)}</section>`;
}
export function recorded(d:GrowthDaily,w?:GrowthWork) {
  const rows=d.results?.filter(r=>r.work===w?.id)??[];
  return `<section><h3>${w?'Owner-reported history':'Unassigned results'}</h3>
    ${rows.map(row=>entry(d,row)+button('correct/'+row.id,'Correct')).join('')}
    ${button('record/'+(w?.id??''),w?'Record action or result':'Add unassigned result')}</section>`;
}
export function weekly(d:GrowthDaily,p:GrowthProfile) {
  const decision=d.advice?.week===d.week?d.advice:undefined;
  return `<section><h3>Weekly review</h3>
    ${d.progress?`<p>Week of ${e(d.week)} · ${e(d.progress.label!)} · ${d.progress.count} / ${d.progress.target} distinct actions</p>`:''}
    <p>Owner reports since ${e(when(d.since!,p.zone))}. Counts include each action once per result type. A draft earns no delivery credit. Earlier notes remain on the original cases.</p>
    ${d.reports.map(report=>`<h4>Last ${report.days} days · since ${e(report.since)}</h4>
      ${report.rows.map(row=>`<details><summary>${e(row.name)}</summary>
        ${row.events.map(id=>{
          const result=d.results!.find(e=>e.id===id)!;
          return entry(d,result)+(result.work?button('work/'+result.work,'Open contribution'):button('correct/'+result.id,'Correct'));
        }).join('')}</details>
        <p>${Object.entries(row.counts).map(([k,n])=>e(growthResults[k as GrowthResult['kind']])+' '+n).join(' · ')}</p>`).join('')||'<p>No recorded results.</p>'}`).join('')}
    ${decision?`<p>${decision.decision==='keep'?'Kept':'Dismissed'} · ${e(decision.text)}</p>`:
      `<div class="growth-note"><strong>Consider this week</strong>${e(d.adviceText)}
        <div class="growth-row">${button('advice/keep','Keep suggestion')}${button('advice/dismiss','Dismiss suggestion')}</div></div>`}
    </section>${recorded(d)}`;
}
