import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import {
  githubDiscussionUrl, growthCanDraft, growthCanWatch, growthNeedsDiscussion, growthSourceSelected, growthSources, type GrowthCase, type GrowthChannel, type GrowthCheck, type GrowthDesk, type GrowthNext,
  type GrowthOpportunity, type GrowthProfile, type GrowthRun, type GrowthSorting, type GrowthView,
} from '@recued/contracts';
import { FeedError } from '../http-toolkit/public-feed.js';
import { reports } from './growth-results.js';
import { capacity, excluded, relevant } from './growth-daily.js';
import { evaluateCriteria } from './growth-criteria.js';
import { discoveryReport, type DiscoveryReport } from './growth-discovery.js';
import { nextCheck } from './resolve-request.js';
import { discoveryFeeds, discussion, GrowthReadError, issueComments, opportunities, rankOpportunity, type GrowthFetch } from './growth-sources.js';
import { firstChannel, templateDraft } from './growth-drafts.js';
import { GROWTH_SORT_BATCH } from './growth-sorting.js';

const day = 86_400_000;
export interface GrowthBook {
  /** D-438. Never spread this into daily review, AI inputs, or the staff view. */
  shares?: import('@recued/contracts').GrowthDeskGrant[];
  companyShares?: import('@recued/contracts').GrowthDeskGrant[];
  companies?: import('@recued/contracts').GrowthCompanySearch;
  revision: number;
  desk?: GrowthDesk;
  binding?: number;
  mode: 'manual' | 'active' | 'paused';
  profile?: GrowthProfile;
  next: GrowthNext;
  usage: GrowthView['usage'];
  cases: GrowthCase[];
  history: GrowthRun[];
  seen: string[];
  baseline: Record<string, string[]>;
  /** Rotate the bounded comment reads when earlier threads all failed a rule. */
  inspectedThrough?: string;
  notice?: string;
  lease?: number;
}

export function nextGrowth(p: GrowthProfile, now: number): GrowthNext {
  const { time, zone } = p;
  const at = (weekday?: number) => nextCheck(weekday ? { kind: 'weekly', weekday, time } : { kind: 'daily', time }, zone, now)!;
  const next: GrowthNext = {
    ...(p.sources.length && { discover: at() }),
    ...(p.plan && { plan: at(1) }),
    ...(p.responses && { responses: now + 6 * 3600000 }),
    ...(p.performance && { performance: at(5) }),
  };
  if (!Object.values(next).every(v => v > now)) throw new Error('Choose another local time.');
  return next;
}

export function caseKey(item: GrowthOpportunity) {
  const url = new URL(item.url);
  url.hash = '';
  url.hostname = url.hostname.replace(/\.$/,'');
  const thread = githubDiscussionUrl(url.href);
  if (thread) return thread.url;
  if (item.source === 'forum' || item.forum_link) {
    const id = url.pathname.match(/^\/t\/(?:(?!\d+\/)[^/]+\/)?([1-9]\d*)(?:\/\d+)?\/?$/)?.[1];
    if (id) return url.origin + '/t/' + id;
  }
  if (url.hostname === 'news.ycombinator.com' && url.pathname === '/item' && /^\d+$/.test(url.searchParams.get('id') ?? ''))
    return url.origin + '/item?id=' + url.searchParams.get('id');
  if (url.hostname === 'dev.to' && /^\/[^/]+\/[^/]+\/?$/.test(url.pathname)) url.search = '';
  url.searchParams.sort();
  return url.href.replace(/\/$/,'');
}

function known(book: GrowthBook, item: GrowthOpportunity) {
  const key = caseKey(item);
  // Older keys already dropped fragments but kept the repository's original case.
  // Only fold case for a canonical GitHub discussion, since other paths can be case-sensitive.
  const seen = githubDiscussionUrl(key)
    ? book.seen.some(old => old.length === key.length && old.toLowerCase() === key)
    : book.seen.includes(key);
  return seen || [...book.desk?.archive ?? [],...book.desk?.aside ?? []].some(c=>caseKey(c)===key)
    || book.cases.some(c => caseKey(c) === key
      || (c.thread && c.thread === item.thread && c.source === item.source && new URL(c.url).host === new URL(item.url).host));
}
const newCase = (book: GrowthBook, item: GrowthOpportunity, now: number): GrowthCase => {
  book.seen = [caseKey(item),...book.seen].slice(0,500);
  return { ...item, id: randomUUID(), opened: now, events: [], watching: false, updates: [], drafts: [] };
};
export function addCase(book: GrowthBook, item: GrowthOpportunity, now: number): GrowthCase | undefined {
  if (known(book,item)) return;
  if (book.cases.length >= 60) {
    const archived = book.cases.findLast(c => c.dismissed && !book.desk?.work.some(w=>w.cases.includes(c.id)));
    if (!archived) return;
    book.cases.splice(book.cases.indexOf(archived),1);
    delete book.baseline[archived.id];
  }
  const entry = newCase(book,item,now);
  book.cases.unshift(entry);
  return entry;
}

export function needsReview(c: GrowthCase, now: number) {
  return !c.dismissed && (!!c.updates.length || (c.follow_up ? c.follow_up <= now : !c.events.length));
}

export function rehearsal(p: GrowthProfile, now: number): GrowthCase[] {
  const sample: GrowthCase[] = [];
  for (const channel of p.channels) {
    const topic = p.topics[0]!;
    const title = channel === 'pitch' ? 'The ' + topic + ' podcast' : channel === 'reply'
      ? 'How do you get started with ' + topic + '?' : topic + ' for ' + p.audience;
    const item: GrowthCase = {
      ...rankOpportunity(p, { title, excerpt: 'Example only · no public search', source: 'owner',
        url: 'https://example.org/sample/' + channel },now),
      id: 'sample-' + channel, opened: now, events: [], drafts: [], updates: [], watching: false,
    };
    item.drafts.push(templateDraft(p,item,channel,now));
    sample.push(item);
  }
  return sample;
}

interface CheckContext {
  now: number;
  fetch: GrowthFetch;
  guard: () => void;
  plan: () => Promise<boolean>;
  prepare: (item: GrowthCase, channel: GrowthChannel) => Promise<void>;
  sort: (finds: GrowthOpportunity[]) => Promise<(GrowthSorting | undefined)[] | undefined>;
}

/** Ask the owner's AI which finds are worth their time. New ones first, then open cases no one has sorted yet.
 * What it sets aside leaves the queue, keeps its reason and never comes back by itself. */
async function sortFinds(book: GrowthBook, p: GrowthProfile, run: GrowthRun, ctx: CheckContext, fresh: GrowthOpportunity[],
  from: Map<string,Set<string>>, report:DiscoveryReport) {
  const desk = book.desk!;
  const daily = p.criteria?.maxDaily;
  const remaining = daily === undefined ? GROWTH_SORT_BATCH : Math.max(0,daily - (book.usage.evaluated ?? 0));
  const limit = Math.min(GROWTH_SORT_BATCH, remaining);
  if (!limit) {
    run.notes.push('Daily limit for AI sorting reached. Ranked finds by words.');
    return;
  }
  const next = fresh.slice(0,limit);
  const open = book.cases.filter(c => c.source !== 'owner' && growthSourceSelected(c,p) && !c.sorted && !c.dismissed && !c.feedback && !c.watching && !c.follow_up
    && !c.updates.length && !c.events.length && !desk.work.some(w => w.cases.includes(c.id)) && !excluded(c,desk)
    && (!p.criteria || (relevant(p,{...c},desk) && evaluateCriteria(c,p.criteria,ctx.now).accepted))).slice(0,limit - next.length);
  const verdicts = next.length + open.length ? await ctx.sort([...next,...open]) : undefined;
  if (!verdicts) return;
  const useful = new Map<GrowthOpportunity,GrowthSorting | undefined>();
  const aside: GrowthCase[] = [];
  for (const [i,item] of next.entries()) {
    const sorted = verdicts[i];
    for (const label of sorted ? from.get(caseKey(item)) ?? [] : []) {
      const search = (desk.searches ??= {})[label] ??= { useful: 0, aside: 0 };
      search[sorted!.pile === 'none' ? 'aside' : 'useful']++;
    }
    if (sorted?.pile === 'none') {
      const entry={ ...newCase(book,item,ctx.now), sorted };
      aside.push(entry);
      report.saved.set(item,entry);
    }
    else useful.set(item,sorted);
  }
  for (const [i,c] of open.entries()) {
    const sorted = verdicts[next.length + i];
    if (!sorted) continue;
    c.sorted = sorted;
    if (sorted.pile !== 'none') continue;
    aside.push(c);
    delete book.baseline[c.id];
  }
  book.cases = book.cases.filter(c => !aside.includes(c));
  if (aside.length) desk.aside = [...aside,...desk.aside ?? []].slice(0,40);
  run.notes.push('Sorted by AI · ' + (verdicts.filter(Boolean).length - aside.length) + ' worth a look, ' + aside.length + ' set aside.');
  for (const label of new Set([...from.values()].flatMap(labels => [...labels]))) {
    const search = desk.searches?.[label];
    if (search && !search.useful && search.aside >= 8)
      run.notes.push(label + ' · ' + search.aside + ' finds so far, all set aside. Try other words or another source in Setup.');
  }
  return useful;
}

function issueQuery(p:GrowthProfile, name:string, now:number) {
  const rule=p.criteria;
  const hard=(mode?:string)=>mode===undefined || mode==='require';
  const state=hard(rule?.stateMode)?rule?.state??'open':'any';
  const {minReplies:min,maxReplies:max}=rule??{};
  const since=(ms:number)=>new Date(now-ms).toISOString().slice(0,10);
  // Ask for a matching page before the server's own, more precise checks.
  // Do not put local keywords, account names or sorting instructions here.
  return [
    '"'+name.replaceAll('"',' ')+'"', 'is:issue', state==='any'?'':'is:'+state,
    ...(p.github!.all?[]:p.github!.projects.map(at=>'repo:'+at)),
    rule?.createdDays && hard(rule.ageMode)?'created:>='+since(rule.createdDays*day):'',
    rule?.activeHours && hard(rule.activityMode)?'updated:>='+since(rule.activeHours*3600000):'',
    !hard(rule?.repliesMode)?'':max!==undefined?'comments:'+(min??0)+'..'+max:min!==undefined?'comments:>='+min:'',
  ].filter(Boolean).join(' ');
}

const bestFirst = (a:GrowthOpportunity,b:GrowthOpportunity) =>
  (b.preference??0)-(a.preference??0) || b.score-a.score || (b.published??0)-(a.published??0) || a.url.localeCompare(b.url);

async function filterFinds(fresh:Map<string,GrowthOpportunity>,book:GrowthBook,p:GrowthProfile,run:GrowthRun,ctx:CheckContext,report:DiscoveryReport) {
  const rules=p.criteria!;
  const inspect=growthNeedsDiscussion(rules);
  const result:GrowthOpportunity[]=[];
  const pending:GrowthOpportunity[]=[];
  let rejected=0;
  function finish(item:GrowthOpportunity) {
    const checks:string[]=[];
    const verdict=evaluateCriteria(item,rules,ctx.now,false,checks);
    if (!verdict.accepted) { report.filtered(item,checks); rejected++; return; }
    report.traces.set(item,checks);
    if (verdict.bonus) item.preference=verdict.bonus;
    item.reasons.push(...verdict.reasons);
    result.push(item);
  }
  for (const item of fresh.values()) {
    if (inspect && item.source==='github' && item.issue) {
      const checks:string[]=[];
      if (!evaluateCriteria(item,rules,ctx.now,true,checks).accepted) { report.filtered(item,checks); rejected++; continue; }
      if (item.issue.comments!==0) {
        report.traces.set(item,checks);
        pending.push(item);
        continue;
      }
      item.issue.discussion={text:'',maintainer:false,contacted:false,solved:false};
    }
    finish(item);
  }
  // Each issue can take several public reads. Keep the rest for the next run.
  const start=pending.findIndex(c=>c.url===book.inspectedThrough)+1;
  const check=[...pending.slice(start),...pending.slice(0,start)].slice(0,6);
  let failed=0;
  for (const item of check) {
    ctx.guard();
    try {
      const data=await ctx.fetch('githubComments',item.url);
      const discussion=issueComments(data,rules.login);
      if (!discussion) throw new Error('No comment details');
      item.issue!.discussion=discussion;
    } catch {
      failed++;
    }
    ctx.guard();
    book.inspectedThrough=item.url;
    finish(item);
  }
  if (failed) run.issues.push('Could not check public comments on '+failed+' GitHub issues. Firm comment rules need evidence.');
  if (pending.length>check.length) run.notes.push('Checked up to six GitHub conversations. Run again to check more.');
  if (rejected) run.notes.push('Filtered out by your criteria · '+rejected+'.');
  return result.sort(bestFirst);
}

async function discover(book: GrowthBook, p: GrowthProfile, run: GrowthRun, ctx: CheckContext) {
  if(p.review && book.desk && run.scheduled && capacity(book.desk,p,ctx.now).used>=p.review.capacity) {
    run.notes.push('Discovery skipped. Your week is full. Release a choice or wait for Monday.');
    return;
  }
  const terms = [...new Set([...p.topics,...p.competitors])];
  const feeds = discoveryFeeds(p);
  const requests = p.sources.flatMap(source => {
    const queries = source==='feed' ? feeds.keys() : source === 'dev' ? terms.map(q => q.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')).filter(Boolean) : terms;
    return [...new Set(queries)].map(name => ({ source, name,
      // Default forum search favors established threads. Ask for recent open
      // conversations before applying the local freshness and relevance filters.
      term: source === 'forum' ? name + ' in:open order:latest_topic'
        : source === 'github' ? issueQuery(p,name,ctx.now)
          : name }));
  });
  if (!requests.length) run.notes.push('Add a link for review or choose a public source in Setup.');
  const candidates: GrowthOpportunity[] = [];
  const report=discoveryReport(feeds);
  const from = new Map<string,Set<string>>();
  const failed = new Set<string>();
  for (let i = 0; i < requests.length; i += 3) {
    ctx.guard();
    const results = await Promise.all(requests.slice(i,i + 3).map(async ({ source, term, name },at,batch) => {
      // A public Discourse forum answers two searches a second from one visitor and refuses the third.
      if (source === 'forum') await setTimeout(700 * batch.slice(0,at).filter(r => r.source === 'forum').length);
      const count=report.request(source,term);
      try {
        const items = opportunities(source, await ctx.fetch(source,term),p,ctx.now,term);
        const label = source === 'feed' ? new URL(name).host + new URL(name).pathname : growthSources[source] + ' · ' + name;
        for (const item of items) from.set(caseKey(item),(from.get(caseKey(item)) ?? new Set()).add(label));
        return items;
      } catch(error) {
        count.failed++;
        if(source==='feed') run.issues.push((feeds.get(term) ?? new URL(term).hostname)+' · '+(error instanceof FeedError?error.message:'Feed unavailable.'));
        else failed.add(error instanceof GrowthReadError ? error.message : growthSources[source] + ' could not answer some searches. Results may be incomplete.');
        return [];
      }
    }));
    ctx.guard();
    candidates.push(...results.flat());
  }
  run.issues.push(...failed);
  if(p.review && book.desk) {
    run.notes.push('Match terms · '+terms.join(', '));
    for(const item of candidates) if(!relevant(p,item,book.desk)) item.score=0;
  }
  const fresh = new Map<string,GrowthOpportunity>();
  for (const item of candidates.sort((a,b) => b.score - a.score || (b.published ?? 0) - (a.published ?? 0) || (p.review ? a.url.localeCompare(b.url) : 0))) {
    const key=caseKey(item);
    if (fresh.has(key)) continue;
    if (item.score < 15) {
      report.observe(key,item,'filtered',p.review?'No matching topic, comparison or audience question':'Low relevance');
    } else if (!p.criteria && item.source !== 'podcasts' && item.published && item.published < ctx.now - 30 * day) {
      report.observe(key,item,'filtered','Older than 30 days');
    } else if (known(book,item)) {
      report.observe(key,item,'seen');
    } else {
      report.observe(key,item,'pending');
      fresh.set(key,item);
    }
  }
  const eligible=p.criteria ? await filterFinds(fresh,book,p,run,ctx,report) : [...fresh.values()];
  const useful = p.sort && book.desk ? await sortFinds(book,p,run,ctx,eligible,from,report) : undefined;
  const added: GrowthCase[] = [];
  for (const item of useful?.keys() ?? eligible) {
    const entry = addCase(book,item,ctx.now);
    if (entry) {
      report.saved.set(item,entry);
      added.push(entry);
    }
    const sorted = useful?.get(item);
    if (entry && sorted) entry.sorted = sorted;
    if (added.length === 5) break;
  }
  run.added = added.length;
  if(requests.length) run.discovery=report.finish(book,eligible);
  if (!added.length && useful?.size !== 0 && book.cases.length >= 60 && !book.cases.some(c => c.dismissed))
    run.issues.push(p.review?'Your queue is full. Archive a finished case to make room.':'Your queue is full. Dismiss finished cases to make room.');
  // The sorting has already said what it did.
  else if (useful) return;
  else if(!added.length && p.review && candidates.some(c=>book.cases.some(old=>caseKey(c)===caseKey(old))))
    run.notes.push('Already in review. Try a different topic to find new matches.');
  else if (!added.length && requests.length && !run.issues.length)
    run.notes.push('No new matches. Try a shorter topic or add a link you know.');
  if(p.review) return;
  for (const entry of added) {
    const channel = firstChannel(p,entry);
    if (channel) await ctx.prepare(entry,channel);
  }
}

async function checkDiscussions(book: GrowthBook, p: GrowthProfile, run: GrowthRun, ctx: CheckContext) {
  const watched = book.cases.filter(c => c.watching && !c.dismissed && growthCanWatch(c,p));
  if (!watched.length) run.notes.push('No discussions selected. Choose Watch on a public discussion.');
  for (const entry of watched) {
    ctx.guard();
    try {
      const sampled = discussion(entry, await ctx.fetch(entry.source === 'hn' ? 'hnComments' : entry.source === 'forum' ? 'forumComments' : 'devComments',entry.thread!));
      const comments = [...new Map(sampled.map(c => [c.id,c])).values()].slice(0,180);
      const baseline = book.baseline[entry.id];
      const ids = comments.map(c => c.id);
      book.baseline[entry.id] = [...new Set([...ids,...(baseline ?? [])])].slice(0,180);
      if (!baseline) {
        run.notes.push('Started watching “' + entry.title + '”. Existing comments excluded.');
        continue;
      }
      const fresh = comments.filter(c => !baseline.includes(c.id));
      if (fresh.length) {
        entry.updates = [...fresh,...entry.updates].slice(0,6);
        run.activity += fresh.length;
      }
    } catch { run.issues.push('Could not check “' + entry.title + '”.'); }
    ctx.guard();
  }
}

function performance(book: GrowthBook, days: number, now: number) {
  const since = now - days * day;
  const events = book.cases.flatMap(c => c.events).filter(e => e.at >= since);
  const completed = events.filter(e => e.kind === 'completed');
  const results = events.filter(e => e.kind === 'result');
  const opened = book.cases.filter(c => c.opened >= since);
  const sources = new Map<string,number>();
  for (const c of opened) {
    const label = c.source === 'owner' ? 'Your links' : growthSources[c.source];
    sources.set(label, (sources.get(label) ?? 0) + 1);
  }
  const breakdown = [...sources].map(([name,n]) => name + ' ' + n).join(', ');
  return days + ' days · ' + opened.length + (opened.length === 1 ? ' opportunity' : ' opportunities') + (breakdown ? ' (' + breakdown + ')' : '')
    + ', ' + completed.length + (completed.length === 1 ? ' action' : ' actions') + ' marked complete, '
    + results.length + (results.length === 1 ? ' recorded outcome.' : ' recorded outcomes.');
}

export async function checkGrowth(book: GrowthBook, p: GrowthProfile, run: GrowthRun, ctx: CheckContext) {
  if (run.checks.includes('discover')) await discover(book,p,run,ctx);
  if (run.checks.includes('responses')) await checkDiscussions(book,p,run,ctx);
  if (p.review && run.checks.includes('plan')) {
    if(!await ctx.plan()) run.notes.push('Choose a contribution with a destination and verified proof before planning an article.');
  } else if (run.checks.includes('plan')) {
    // Automatic planning is for untouched opportunities. A reminder or
    // discussion update is for the owner, not consent to reuse a closed case.
    const best = book.cases.filter(c => !c.dismissed && !c.events.length && growthCanDraft(c,'article',p)
      && !c.drafts.some(d => d.channel === 'article')).sort((a,b) => b.score - a.score)[0];
    if (best) {
      await ctx.prepare(best,'article');
      run.planned = best.id;
      run.notes.push('Article plan and draft for “' + best.title + '”.');
    } else run.notes.push('No new topic for an article. Add a link or find more opportunities.');
  }
  if(p.review && book.desk && run.checks.includes('performance')) {
    const review=reports(book.desk,p,ctx.now);
    for(const row of review.reports) {
      const actions=row.rows.reduce((n,r)=>n+(r.counts.action??0),0);
      run.notes.push(row.days+' days · '+actions+' owner-reported actions. See History for outcomes by destination.');
    }
    const goal=review.progress;
    if(goal) run.notes.push('This week · '+goal.label+' · '+goal.count+' / '+goal.target);
    run.notes.push(review.adviceText);
  } else if (run.checks.includes('performance')) {
    run.notes.push(performance(book,7,ctx.now),performance(book,30,ctx.now));
    for (const source of [...Object.keys(growthSources),'owner'] as GrowthCase['source'][]) {
      const current = book.cases.filter(c => c.source === source);
      const count = (kind: 'result' | 'completed') => current.filter(c =>
        c.events.some(e => e.kind === kind && e.at >= ctx.now - 30 * day)).length;
      const done = count('completed'), outcomes = count('result');
      if (done || outcomes) run.notes.push((source === 'owner' ? 'Your links' : growthSources[source])
        + ' · cases in 30 days with a completed action ' + done + ' · with a recorded outcome ' + outcomes + '.');
    }
    const due = book.cases.filter(c => needsReview(c,ctx.now)).length;
    run.notes.push(due ? 'Review ' + due + ' open items before expanding your search.' :
      'Record replies and referrals on completed cases to compare which channels worked.');
  }
}
