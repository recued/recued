import type {
  GrowthCase, GrowthDiscovery, GrowthDiscoverySource, GrowthFindDetail, GrowthOpportunity, GrowthSource, GrowthSourceCount,
} from '@recued/contracts';
import type { GrowthBook } from './growth-checks.js';
import { excluded } from './growth-daily.js';

/** Each normalized link belongs to one source. Keep only the selected version, even if
 * several queries found it. Observe the existing filters instead of running them again. */
export function discoveryReport(feeds: Map<string,string|undefined>) {
  const counts=new Map<GrowthDiscoverySource,GrowthSourceCount>();
  const results=new Map<string,GrowthOpportunity>();
  const traces=new Map<GrowthOpportunity,string[]>();
  const decisions=new Map<GrowthOpportunity,{status:GrowthFindDetail['status'];why?:string}>();
  const saved=new Map<GrowthOpportunity,GrowthCase>();
  function request(source:GrowthSource,term:string) {
    const key=source==='feed' && feeds.get(term)?'discussions':source;
    const row=counts.get(key)??{source:key,requests:0,failed:0,found:0,filtered:0,seen:0,pending:0,qualified:0,added:0,aside:0,ids:[]};
    row.requests++;
    counts.set(key,row);
    return row;
  }
  function observe(key:string,item:GrowthOpportunity,status:GrowthFindDetail['status'],why?:string) {
    // A lower ranked copy may pass the age check where the first did not.
    if(results.has(key) && status==='filtered') return;
    results.set(key,item);
    decisions.set(item,{status,why});
  }
  function filtered(item:GrowthOpportunity,checks:string[]) {
    decisions.set(item,{status:'filtered',why:checks.pop()??'Did not meet the campaign rules'});
    traces.set(item,checks);
  }
  function finish(book:GrowthBook,eligible:GrowthOpportunity[]):GrowthDiscovery {
    for(const item of eligible) decisions.set(item,{status:'qualified'});
    const items:GrowthFindDetail[]=[];
    for(const item of results.values()) {
      if(item.source==='owner') continue;
      const {title,excerpt,url,published,engagement,issue}=item;
      const source=item.source==='feed' && item.feed && feeds.get(item.feed)?'discussions':item.source;
      const row=counts.get(source)!;
      const {status,why}=decisions.get(item)!;
      row.found++;
      row[status]++;
      // Don't retain a copy of blocked or muted material for the report.
      if(book.desk && excluded(item,book.desk)) continue;
      const c=saved.get(item);
      const checks=traces.get(item)??[];
      if(c) {
        if(checks.length) c.checks=checks;
        row.ids.push(c.id);
        if(c.sorted?.pile==='none') row.aside++;
        else row.added++;
      }
      items.push({source,title,excerpt,url,published,engagement,status,
        ...(issue&&{issue:{state:issue.state,updated:issue.updated}}),
        ...(c&&{id:c.id}),reasons:[...item.reasons,...checks],
        why:why??(status==='pending'?'The search reached its limit of six GitHub comment checks.':
          c?.sorted?.pile==='none'?'Set aside by AI':!c && status==='qualified'?'Passed the rules, outside this run’s review limit':undefined)});
    }
    return {counts:[...counts.values()],items};
  }
  return {request,observe,filtered,traces,saved,finish};
}
export type DiscoveryReport=ReturnType<typeof discoveryReport>;

/** Counts at discovery are fixed. Kept counts individual finds still linked to
 * work, including closed work. Releasing a choice updates all affected rows. */
export function discoveryHistory(book:GrowthBook) {
  const kept=new Set(book.desk?.work.flatMap(work=>work.cases));
  return book.history.map(run=>{
    if(!run.discovery) return run;
    const {counts,items}=run.discovery;
    const discovery:GrowthDiscovery={
      counts:counts.map(row=>book.desk?{...row,kept:row.ids.filter(id=>kept.has(id)).length}:row),
      ...(items&&{items:items.filter(c=>!book.desk||!excluded(c,book.desk))}),
    };
    return {...run,discovery};
  });
}
