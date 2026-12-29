import { growthChannels, growthReplyDraft, growthReplyUses, growthResults, type GrowthDaily, type GrowthProfile, type GrowthReport, type GrowthResult, type GrowthWork } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { external } from './growth-daily.js';
import { button, when } from './growth-setup.js';

function entry(d:GrowthDaily,row:GrowthResult) {
  const action=d.results?.find(e=>e.work===row.work && e.kind==='action');
  return `<p><strong>${e(row.replyUse?growthReplyUses[row.replyUse]:row.metric??growthResults[row.kind])}</strong> · ${e(row.date)}
    ${action&&action!==row?' · Action on '+e(action.date):''} · ${e(row.note)}
    ${row.url?external(row.url,'Evidence'):''}</p>`;
}
export function resultEditor(d:GrowthDaily,w?:GrowthWork,existing?:GrowthResult) {
  const action=d.results?.some(e=>e.work===w?.id && e.kind==='action');
  const draft=d.replyReporting && growthReplyDraft(w);
  const rows=d.results?.filter(e=>e.work===w?.id)??[];
  const metric=existing?.metric??(d.progress?.kind==='milestone'?d.progress.label:undefined);
  const options=Object.entries(growthResults).filter(([k])=>{
    if(k==='milestone'&&!metric || k==='unrelated'&&!d.replyReporting) return false;
    if(!w) return ['inquiry','reply','placement','invitation'].includes(k);
    if(existing?.kind==='skipped') return k==='skipped';
    if(k==='skipped') return draft && !w.closed && !rows.length;
    if(existing?.kind==='action') return k==='action';
    if(!action) return k==='action'||k==='pending';
    if(k==='reply' && draft && rows.some(row=>row.kind==='reply' && row!==existing)) return false;
    return k!=='action' && k!=='pending';
  }).flatMap(([k,label])=>{
    if(k==='action' && draft && (!existing || existing.replyUse)) {
      return Object.entries(growthReplyUses).filter(([use])=>use!=='as_written'||w?.draft?.author!=='owner');
    }
    return [[k,k==='milestone'?metric!:label]];
  });
  const selected=existing?.replyUse??existing?.kind;
  return `<section><h3>${existing?'Correct result':w?'Record what happened':'Record an unassigned result'}</h3>
    <p>${w?external(w.route!.url,w.route!.name)+' · ':''}Only record what you observed. Saving here won’t send or publish anything.
    ${!action&&w?'Marking an action keeps the reviewed version and sets a reminder. For an uncertain send, check the original service.':''}</p>
    ${draft && !existing ? `<p>${action?'Count the first response about your reply. Ads and unrelated messages do not count.':
      'Choose a posted reply only if you posted it yourself. Skipping closes this contribution without counting a post.'}</p>`:''}
    <label>Result<select name="result-kind">${draft && !existing?'<option value="">Choose what happened</option>':''}
      ${options.map(([k,label])=>`<option value="${e(k)}"${k===selected?' selected':''}>${e(label)}</option>`).join('')}</select></label>
    <label>Date<input type="date" name="result-date" value="${e(existing?.date??d.today)}" max="${e(d.today)}"></label>
    <label>${draft?'Private note · what happened and why?':'Short note'}<textarea name="result-note" maxlength="350">${e(existing?.note??'')}</textarea></label>
    <label>Public link · optional<input type="url" name="result-url" maxlength="500" value="${e(existing?.url??'')}"></label>
    ${button('save-result',existing?'Save correction':'Save result',true)}</section>`;
}
export function recorded(d:GrowthDaily,w?:GrowthWork) {
  const rows=d.results?.filter(r=>r.work===w?.id)??[];
  const reply=d.replyReporting && growthReplyDraft(w);
  const prompt=reply?(rows.some(r=>r.kind==='action')?'Record a response':'Record reply use'):w?'Record action or result':'Add unassigned result';
  return `<section><h3>${reply?'Reply · '+external(w!.route!.url,w!.route!.name):w?'Owner-reported history':'Unassigned results'}</h3>
    ${rows.map(row=>entry(d,row)+button('correct/'+row.id,'Correct')).join('')}
    ${rows.some(r=>r.kind==='skipped')?'':button('record/'+(w?.id??''),prompt)}</section>`;
}

const formats={text:'Written piece',demo:'Demo outline',checklist:'Checklist'};
function comparisons(report:GrowthReport) {
  const rows=report.comparisons;
  if(!rows) return '';
  if(!rows.length) return report.rows.length?'<p>No sends or posts recorded in this period.</p>':'';
  return `<div class="growth-note"><strong>First relevant replies</strong>
    ${Object.entries(growthChannels).map(([channel,label])=>{
      const group=rows.filter(r=>r.channel===channel).sort((a,b)=>a.format.localeCompare(b.format));
      if(!group.length) return '';
      return `<div><strong>${e(label)}</strong><div class="growth-columns">
        ${group.map(r=>`<div>
          <p>${e(formats[r.format])} · ${r.complete?
            `<b>${r.replied} of ${r.complete}</b> in time${r.complete<5?' · Small sample':''}`:'No complete windows yet'}</p>
          <small>${r.complete?`Later ${r.later} · Unknown ${r.unknown} · `:''}Still open ${r.pending}</small>
        </div>`).join('')}</div></div>`;
    }).join('')}</div>`;
}

export function weekly(d:GrowthDaily,p:GrowthProfile) {
  const decision=d.advice?.week===d.week?d.advice:undefined;
  return `<section><h3>Weekly review</h3>
    ${d.progress?`<p>Week of ${e(d.week)} · ${e(d.progress.label!)} · ${d.progress.count} / ${d.progress.target} distinct actions</p>`:''}
    <p>Owner reports since ${e(when(d.since!,p.zone))}. Each action counts once per result type. Drafts and skips are not posts. Ads are not relevant replies. Private case notes stay on the find.</p>
    ${d.reports.some(r=>r.comparisons?.length)?`<div><h4>Compare results</h4>
      <p>Compare formats within a channel by send or publication date. We count the first relevant reply
      dated that day or either of the next two dates (${e(p.zone)}).</p>
      <p>Once all three dates have ended, the total includes every contribution, even those with no
      recorded relevant reply (unknown). Totals by destination can include replies to older posts.</p></div>`:''}
    ${d.reports.map(report=>`<h4>Last ${report.days} days · since ${e(report.since)}</h4>
      ${comparisons(report)}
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
