import type { OutcomeComparison, OutcomeMeasure, OutcomePeriod, PlaybookHistory } from '@recued/contracts';
import {e} from '@recued/ui-shared';
import {when,caseHref} from './flow-model.js';
import {liveButton} from './flow-live-view.js';

export interface ReportView {days:7|30; index:number; report:OutcomeComparison}
const elapsed=(ms:number)=>ms<60_000?'Under 1 min':ms<3600_000?Math.round(ms/60_000)+' min':
  ms<86400_000?(ms/3600_000).toFixed(1)+' hr':(ms/86400_000).toFixed(1)+' days';
const links=(id:string,ids:string[],text:string)=>{
  if (!ids.length) return e(text);
  return `<details><summary>${e(text)}</summary>${ids.map(key=>
    `<a style="display:block;overflow-wrap:anywhere" href="${e(caseHref(id,key))}">Case ${e(key.slice(-6))}</a>`).join('')}</details>`;
};
export const resultsPanel=(history:PlaybookHistory,view:ReportView)=>{
  const {current,prior,beforeTracking}=view.report;
  const id=history.automation_id;
  const one=(p:OutcomePeriod,metric:OutcomeMeasure,format=(n:number)=>String(n),sample=false)=>{
    const text=metric.value===null || (!p.sampled.length && !metric.samples)?'No data':format(metric.value);
    return links(id,metric.cases,text)+(sample && metric.samples?`<small>${metric.samples} measured</small>`:'');
  };
  const row=(label:string,cell:(p:OutcomePeriod)=>string)=>`<tr><th scope="row">${e(label)}</th>
    <td>${cell(current)}</td>${prior?`<td>${cell(prior)}</td>`:''}</tr>`;
  const counts=(ids:string[])=>links(id,ids,String(ids.length));
  const labels=new Set([...current.results,...(prior?.results??[])].map(result=>result.label));
  return `<style>.lc-metrics{width:100%;border-collapse:collapse;table-layout:fixed;overflow-wrap:anywhere;font-size:14px}
    .lc-metrics th,.lc-metrics td{text-align:start;font-variant-numeric:tabular-nums;padding:11px 4px;vertical-align:top;border-bottom:1px solid var(--border)}
    .lc-metrics th{font-weight:550}.lc-metrics summary{cursor:pointer;color:var(--accent)}
    .lc-metrics small{margin-top:3px}</style>
    <h2>Results by version</h2>
    <label>Compare up to<select id="lc-days"><option value="7">7 days</option><option value="30"${view.days===30?' selected':''}>30 days</option></select></label>
    ${history.versions.length>1?`<label>Compare with<select id="lc-prior">
      ${history.versions.slice(1).map((v,i)=>`<option value="${i+1}"${view.index===i+1?' selected':''}>${e(when(v.at))}</option>`).join('')}</select></label>`:''}
    <p>Current · ${e(when(current.from))} to ${e(when(current.until))}</p>
    ${prior?`<p>Earlier · ${e(when(prior.from))} to ${e(when(prior.until))}</p>
      <small>Equal periods of ${e(elapsed(current.until-current.from).toLowerCase())}. ${prior.version===current.version?'Both use the same version.':'Each ends when the version changed or at the latest check.'}</small>`:
      '<p>No comparable earlier period yet.</p>'}
    <p>Only cases opened in each period count. Expand a number to inspect the cases.</p>
    <table class="lc-metrics"><thead><tr><th>Measure</th><th>Current</th>${prior?'<th>Earlier</th>':''}</tr></thead><tbody>
    ${row('Cases',p=>counts(p.sampled))}
    ${row('Verified outcomes',p=>one(p,p.confirmed,n=>`${n} (${Math.round(n/p.sampled.length*100)}%)`))}
    ${[...labels].map(label=>row(label,p=>counts(p.results.find(result=>result.label===label)?.cases??[]))).join('')}
    ${row('No verified outcome',p=>counts(p.missing))}
    ${row('Still waiting',p=>one(p,p.unresolved))}
    ${row('Average wait for a reply',p=>one(p,p.waiting,elapsed,true))}
    ${row('Average time to handle a block',p=>one(p,p.handled,elapsed,true))}
    ${row('Your actions',p=>one(p,p.intervention))}
    ${row('Corrections',p=>one(p,p.correction))}
    ${row('Actions per verified outcome',p=>one(p,p.actionsPerOutcome,n=>n.toFixed(1)))}
    ${row('Setup to first approved result',p=>one(p,p.timeToApproval,elapsed))}
    </tbody></table>
    <p>${beforeTracking} earlier ${beforeTracking===1?'case lacks':'cases lack'} version evidence. ${current.limited||prior?.limited?'Only the newest 500 cases per period are included.':''}</p>
    <details><summary>How these numbers work</summary><p>Sending an offer or a reminder does not confirm a booking or payment. Unconfirmed, missing and unsupported results have no verified outcome.</p>
    <p>Wait time runs from the last reply sent to the next incoming message. Reminders do not restart the clock. Only finished waits and decisions count. A block ends at an approval decision or when a lost time is addressed. Setup uses the first approved action recorded on the original version. Older setups may lack that record.</p>
    <p>Your actions include approval decisions, taking over, handing back, correcting a result and moving a reminder. Corrections include edits, declines and changes you explicitly made. These counts describe recorded work. They cannot tell us what would have happened with another rule.</p></details>
    ${liveButton('dismiss-results','Back to rules')}`;
};
