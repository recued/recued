import {
  growthRejections, growthSources, type GrowthCase, type GrowthDeskFind, type GrowthProfile, type GrowthRejection,
} from '@recued/contracts';
import { feedAddress } from '../http-toolkit/public-feed.js';
import type { GrowthBook } from './growth-checks.js';
import { choose, dailyReview } from './growth-daily.js';
import { invalid, link } from './growth-sources.js';

function plain(value:string, limit:number) {
  return value.slice(0,3000).replace(/<[^<>]{0,600}>/g,' ')
    .replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu,' ').trim()
    .slice(0,limit).replace(/\p{Cs}/gu,'').trimEnd();
}

/** Allowlist fields even for public finds. Reasons, draft text, feed settings
 * and the discussion used to check a criterion belong to the owner. */
function project(c:GrowthCase, group:string[]):GrowthDeskFind|undefined {
  if (c.source==='owner' || !Object.hasOwn(growthSources,c.source) || c.watching || c.conversation ||
      c.drafts.length || c.dismissed!==undefined || c.follow_up!==undefined) return;
  const title=plain(c.title,180);
  if (!title || /[\p{Cc}\p{Bidi_Control}]/u.test(c.url)) return;
  let url:string;
  try {
    // Apply the same public-address policy as feed articles without visiting the link.
    url=link(feedAddress(c.url));
  } catch { return; }
  // Removing tracking parameters can percent-encode the remaining values.
  if (url.length>500) return;
  return {
    id:c.id, source:c.source, url, title, excerpt:plain(c.excerpt,350), group:[...group],
    ...(typeof c.published==='number' && Number.isFinite(new Date(c.published).getTime()) && {published:c.published}),
  };
}

/** The caller has checked the grant, installed pack and read permission.
 * Group first, as Keep does. Filtering the cases before grouping could make
 * the contract reserve a private case it was never shown. */
export function deskFinds(b:GrowthBook, p:GrowthProfile, now:number):GrowthDeskFind[] {
  if (!b.desk || !p.review) return [];
  const byId=new Map(b.cases.map(c=>[c.id,c]));
  // Keep needs the original cases, each uniquely identifiable and parseable by dailyReview.
  if (byId.size!==b.cases.length || b.cases.some(c=>!URL.canParse(c.url))) return [];
  const research=new Set(b.desk.research?.map(row=>row.id));
  return dailyReview(b,p,now,true).groups.flatMap(({cases})=>{
    const rows:GrowthDeskFind[]=[];
    for (const id of cases) {
      const c=byId.get(id);
      if (!c || research.has(id)) return [];
      const row=project(c,cases);
      if (!row) return [];
      rows.push(row);
    }
    return rows;
  });
}

export function decideFind(b:GrowthBook, p:GrowthProfile, now:number, id:string, decision:string):void {
  // Time and other campaigns' contact blocks can change without a local revision.
  if (typeof id!=='string' || typeof decision!=='string' ||
      (decision!=='keep' && !Object.hasOwn(growthRejections,decision)) ||
      !deskFinds(b,p,now).some(row=>row.id===id))
    return invalid('Choose a find and a decision from the current review.');
  choose(b,p,now,true,decision==='keep' ? {kind:'keep',id} : {kind:'reject',id,reason:decision as GrowthRejection});
}
