import {
  GROWTH_PACK, RpcError, growthGoals, growthMetrics, growthChannels, growthProject, growthSources, isChatModelSourceId,
  type GrowthCase, type GrowthPlan, type GrowthOpportunity, type GrowthProfile, type GrowthSource,
} from '@recued/contracts';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { RecipeStore } from '../recipe-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import { feedAddress, readPublicFeed } from '../http-toolkit/public-feed.js';
import { publicFetch } from '../http-toolkit/public-fetch.js';
import { fields } from './resolve-request.js';

export function invalid(message: string): never { throw new RpcError('bad_request', message, 400); }
export function text(value: unknown, length: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > length || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value))
    return invalid('Enter ' + label + ' (up to ' + length + ' characters).');
  return value.trim();
}
export function integer(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    return invalid('Choose ' + label + ' between ' + min + ' and ' + max + '.');
  return value;
}
function flag(value: unknown) {
  return typeof value === 'boolean' ? value : invalid('Review your schedule choices.');
}
export function link(value: unknown): string {
  const input = text(value, 500, 'a public HTTPS link');
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 500) {
      for (const key of [...url.searchParams.keys()]) if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
      return url.href;
    }
  } catch { /* Report a safe validation error. */ }
  return invalid('Use an HTTPS link without sign-in details.');
}
function list(raw: unknown, max: number, label: string) {
  if (!Array.isArray(raw) || raw.length > max) return invalid('Choose up to ' + max + ' ' + label + '.');
  return [...new Set(raw.map(v => text(v, 64, label)))];
}
function choices<T extends string>(raw: unknown, labels: Record<T, string>): T[] {
  const values = list(raw, Object.keys(labels).length, 'options');
  if (values.some(v => !Object.hasOwn(labels, v))) return invalid('Choose a listed option.');
  return values as T[];
}
function forumHost(value: unknown) {
  const host = text(value,253,'a public Discourse domain').toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    return invalid('Enter only a public forum domain such as forum.example.org.');
  return host;
}
/** One to five public projects, each as owner/name or as its GitHub address. */
function githubProjects(raw: unknown) {
  const wrong = 'Enter one to five public GitHub projects as owner/name.';
  if (!Array.isArray(raw) || !raw.length || raw.length > 5) return invalid(wrong);
  const names = raw.map(v => text(v,160,'a GitHub project').replace(/^(https:\/\/)?(www\.)?github\.com\//i,'').replace(/(\.git)?\/?$/,''));
  if (names.some(n => !/^[a-z\d](?:-?[a-z\d]){0,38}\/[\w.-]{1,100}$/i.test(n))) return invalid(wrong);
  return names.filter((n,i) => names.findIndex(other => other.toLowerCase() === n.toLowerCase()) === i);
}
function readPlan(raw:unknown):GrowthPlan {
  const r=fields(raw,['goal','capacity','objective','steps','success']);
  const goal=choices([r.goal],growthGoals)[0]!;
  const plan:GrowthPlan={goal,capacity:integer(r.capacity,1,21,'contributions per week')};
  if(goal==='custom') plan.objective=text(r.objective,240,'your focus');
  if(r.steps!==undefined) {
    if(!Array.isArray(r.steps) || r.steps.length>10) return invalid('Choose up to ten review steps.');
    const steps=r.steps.map(s=>text(s,160,'a review step'));
    if(steps.some(s=>/[\r\n]/.test(s)) || new Set(steps).size!==steps.length)
      return invalid('Use one distinct review step per line.');
    if(steps.length) plan.steps=steps;
  }
  if(r.success!==undefined) {
    const m=fields(r.success,['kind','target','label']);
    const kind=choices([m.kind],growthMetrics)[0]!;
    plan.success={kind,target:integer(m.target,1,999,'a weekly target'),
      ...(kind==='milestone'&&{label:text(m.label,100,'a custom result')})};
  }
  return plan;
}
export function readGrowthProfile(input: unknown): GrowthProfile {
  const p = fields(input, ['campaignName','business','website','audience','voice','topics','competitors','sources','channels','forum',
    'evidence','model','daily_calls','daily_tokens','time','zone','responses','plan','performance','review','feeds','github','sort']);
  const review = p.review === undefined ? undefined : readPlan(p.review);
  const topics = list(p.topics, 3, 'topics');
  const channels = choices(p.channels, growthChannels);
  const sources = choices(p.sources, growthSources);
  const feeds:string[]=[];
  if(sources.includes('feed')) {
    if(!review||!Array.isArray(p.feeds)||!p.feeds.length||p.feeds.length>3)
      return invalid('Choose the new review and one to three public feeds.');
    for(const raw of p.feeds) {
      try {const addr=feedAddress(raw); if(!feeds.includes(addr)) feeds.push(addr);}
      catch {return invalid('Use a public HTTPS feed address without credentials.');}
    }
  } else if(p.feeds!==undefined) return invalid('Select publication feeds first.');
  const forum = sources.includes('forum') ? fields(p.forum,['host','replies']) : undefined;
  const github = sources.includes('github') ? fields(p.github,['projects','replies']) : undefined;
  if (!github && p.github !== undefined) return invalid('Select GitHub issues first.');
  if (!topics.length || !channels.length) return invalid('Choose a topic and at least one type of draft.');
  if (!Array.isArray(p.evidence) || !p.evidence.length || p.evidence.length > 5)
    return invalid('Add one to five facts, each with its source link.');
  const evidence = p.evidence.map(raw => {
    const item = fields(raw, ['url','fact']);
    return { url: link(item.url), fact: text(item.fact, 600, 'a verified fact') };
  });
  if (p.model !== 'off' && !isChatModelSourceId(p.model)) return invalid('Choose an AI slot, the pool or templates.');
  if (p.sort !== undefined && (p.sort !== true || !review || p.model === 'off'))
    return invalid('To sort finds with AI, use the new review and choose an AI.');
  const zone = text(p.zone, 80, 'a time zone');
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { return invalid('Choose a valid time zone.'); }
  if (typeof p.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time)) return invalid('Choose a daily time.');
  if (p.plan && !channels.includes('article')) return invalid('Enable articles before adding weekly planning.');
  if (p.responses && !sources.some(s => s === 'hn' || s === 'dev' || s === 'forum'))
    return invalid('Discussion checks need a forum, Hacker News or DEV.');
  return {
    ...(review && {review}),
    ...(p.campaignName!==undefined && {campaignName:text(p.campaignName,100,'a campaign name')}),
    business: text(p.business, 100, 'a business name'), website: link(p.website),
    audience: text(p.audience, 300, 'an audience'), voice: text(p.voice, 180, 'a language and tone'),
    ...(forum && { forum: {host:forumHost(forum.host),replies:flag(forum.replies)} }),
    ...(github && { github: {projects:githubProjects(github.projects),replies:flag(github.replies)} }),
    ...(p.sort === true && { sort: true as const }),
    ...(feeds.length && {feeds}),topics, competitors: list(p.competitors, 2, 'competitors'), sources, channels, evidence, model: p.model,
    daily_calls: integer(p.daily_calls, 0, 10, 'a daily call limit'),
    daily_tokens: integer(p.daily_tokens, 0, 500000, 'a daily token threshold'),
    time: p.time, zone, responses: flag(p.responses), plan: flag(p.plan), performance: flag(p.performance),
  };
}

// The automation can run exactly the read in each installed recipe. A replacement
// recipe cannot add a step, change the target or inject more query parameters.
const reads = {
  hn: ['find-audience-questions','https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=8&query='],
  dev: ['find-audience-authors','https://dev.to/api/articles?per_page=8&tag='],
  podcasts: ['find-audience-podcasts','https://itunes.apple.com/search?media=podcast&entity=podcast&country=US&limit=8&term='],
  hnComments: ['check-audience-discussion','https://hn.algolia.com/api/v1/search_by_date?hitsPerPage=8&tags=comment,story_'],
  forum: ['find-audience-topics','https://{{config.host}}/search.json?q='],
  forumComments: ['check-audience-topic','https://{{config.host}}/t/'],
  devComments: ['check-audience-article','https://dev.to/api/comments?a_id='],
  github: ['find-audience-issues','https://api.github.com/search/issues?per_page=16&sort=created&order=desc&q='],
} as const;
export type GrowthRead = keyof typeof reads|'feed';
/** A failed read in words the owner can act on. */
export class GrowthReadError extends Error {}
export type GrowthFetch = (read: GrowthRead, term: string, host?: string) => Promise<unknown>;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function addressTemplate(store: Pick<RecipeStore, 'get'>, read: keyof typeof reads): string | undefined {
  const [id, base] = reads[read];
  const recipe = store.get(id);
  if (recipe?.version !== 1 || recipe.recipe_id !== id || recipe.prefetch_steps?.length || recipe.trigger_steps?.length || !Array.isArray(recipe.steps) || recipe.steps.length !== 2) return;
  const [encode,get] = recipe.steps;
  const address = base + '{{step.encoded}}' + (read === 'forumComments' ? '.json' : '');
  if (!isDeepStrictEqual(encode,{ id: 'encoded', transform: 'url_encode', input: '{{config.query}}', form: true })) return;
  // Install lowers canonical kernel operations to their backing ingredients.
  if (isDeepStrictEqual(get,{ id: 'results', op: 'core.http.get', args: { address } })
    || isDeepStrictEqual(get,{ id: 'results', ingredient: 'http-get', input: { address } })) return address;
}
/** GitHub answers ten searches a minute to one address without an account. All campaigns share them. */
function githubTurn(now = Date.now, wait: (ms: number) => Promise<unknown> = setTimeout) {
  const asked: number[] = [];
  return async () => {
    while (asked.length >= 9 && now() - asked[asked.length-9]! < 60_000) await wait(asked[asked.length-9]! + 60_000 - now());
    asked.push(now());
    if (asked.length > 9) asked.shift();
  };
}
export function growthPack(contracts: Pick<ContractStore, 'get'>, recipes: Pick<RecipeStore, 'get'|'listForPack'>,
  fetchPublic = publicFetch, turn = githubTurn()) {
  const feedId='find-audience-feed';
  function validFeed() {
    const r=recipes.get(feedId);
    const args={feed_address:'{{config.feed}}'};
    return r?.recipe_id===feedId && r.version===1 && !r.prefetch_steps?.length && !r.trigger_steps?.length &&
      (isDeepStrictEqual(r.steps,[{id:'results',op:'core.http.get',args}]) ||
       isDeepStrictEqual(r.steps,[{id:'results',ingredient:'http-get',input:args}]));
  }
  const inventory=()=>record(contracts.get('installed_pack',[GROWTH_PACK])?.value);
  // Version 2 of the pack brought feeds, version 3 GitHub issues.
  const version=()=>Number(['1','2','3'].find(v=>v===inventory().version) ?? 0);
  return {
    supportsFeeds:()=>version()>=2 && validFeed(),
    supportsGithub:()=>version()>=3 && !!addressTemplate(recipes,'github'),
    installed: () => {
      const row = inventory();
      if (row.pack_slug !== GROWTH_PACK || row.publisher !== 'recued-core' || !version()
        || typeof row.installed_at !== 'number') return;
      const has=(Object.keys(reads) as (keyof typeof reads)[]).filter(read=>read!=='github' || version()>=3);
      const required:string[]=has.map(read=>reads[read][0]);
      if(version()>=2) {
        if(!validFeed()) return;
        required.push(feedId);
      }
      if(!isDeepStrictEqual([...recipes.listForPack(GROWTH_PACK)].sort(),required.sort())) return;
      if (has.every(read => addressTemplate(recipes,read))) return row.installed_at;
    },
    fetch: async (read: GrowthRead, term: string, host?: string) => {
      if(read==='feed') {
        if(version()<2 || !validFeed()) throw new Error('Feed recipe unavailable.');
        return readPublicFeed(term,fetchPublic);
      }
      const template = addressTemplate(recipes, read);
      if (!template) throw new Error('Recipe unavailable.');
      if (read === 'github') await turn();
      if (read === 'forumComments' && !idOf(term)) invalid('Choose a public discussion.');
      const target = template.includes('{{config.host}}') ? template.replace('{{config.host}}',forumHost(host)) : template;
      const address = target.replace('{{step.encoded}}', new URLSearchParams([['',term]]).toString().slice(1));
      // Sixteen issues come with their full text, up to 64 KB each.
      const response = await fetchPublic(address, { maxBytes: read === 'github' ? 2_000_000 : 512000, timeoutMs: 8000, overflow: 'fail',
        maxRedirects: 0, httpsOnly: true, accept: 'application/json', userAgent: 'Recued/1.0 (audience research)' });
      if (read === 'github' && response.status === 422)
        throw new GrowthReadError('GitHub finds none of your projects. Check the names in Setup. Private projects can’t be searched.');
      if (read === 'github' && (response.status === 403 || response.status === 429))
        throw new GrowthReadError('GitHub limits searches without an account. The next run tries again.');
      if (response.status !== 200) throw new Error('Public read failed.');
      return JSON.parse(response.body.toString('utf8')) as unknown;
    },
  };
}

const clean = (v: unknown, limit = 350) => typeof v === 'string' ? v.slice(0, 3000)
  .replace(/<[^>]{0,600}>/g, ' ').replace(/&amp;/g,'&').replace(/&#x27;/g,"'").replace(/&quot;/g,'"')
  .replace(/[\s\x00-\x1f]+/g,' ').trim().slice(0,limit) : '';
/** An issue starts with its project's form: headings, ticked boxes, versions. Keep the part that names a term. */
function issueText(body: unknown, terms: string[]) {
  if (typeof body !== 'string') return '';
  const words = body.slice(0,65536).replace(/<!--[\s\S]*?-->/g,' ').replace(/```[\s\S]*?(```|$)/g,' ')
    .split('\n').filter(line => !/^\s*(#{1,6}\s|[-*] \[[ x]\]|\|)/i.test(line)).join(' ')
    .replace(/!?\[([^\]]{0,300})\]\([^)\s]{0,600}\)/g,'$1').replace(/[`*_>]+/g,' ').replace(/<[^>]{0,600}>/g,' ').replace(/\s+/g,' ').trim();
  const lower = words.toLowerCase();
  const at = Math.min(...terms.map(t => lower.indexOf(t.toLowerCase())).filter(i => i >= 0));
  if (!Number.isFinite(at) || at < 200) return clean(words);
  const from = Math.max(at - 150,0);
  const sentence = words.slice(from,at).search(/[.!?] /);
  return clean('… ' + words.slice(from + (sentence < 0 ? words.slice(from).indexOf(' ') + 1 : sentence + 2)));
}
const idOf = (value: unknown) => typeof value === 'string' || typeof value === 'number'
  ? /^[1-9]\d{0,15}$/.test(String(value)) ? String(value) : '' : '';
const hnLink = (id: string) => 'https://news.ycombinator.com/item?id=' + id;
export function rankOpportunity(p: GrowthProfile, item: Omit<GrowthOpportunity,'score'|'reasons'>, now: number): GrowthOpportunity {
  const corpus = (item.title + ' ' + item.excerpt).toLowerCase();
  const match = (terms: string[]) => terms.find(term => corpus.includes(term.toLowerCase()));
  const topic = match(p.topics);
  const competitor = match(p.competitors);
  const audience = match(p.audience.split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 4));
  let score = 0;
  const reasons: string[] = [];
  const add = (n: number, why: string) => { score += n; reasons.push(why); };
  if (topic) add(30,'Topic · ' + topic);
  if (competitor) add(20,'Competitor · ' + competitor);
  if (audience) add(15,'Audience · ' + audience);
  if (item.source === 'owner') add(25,'Selected by you');
  if (item.published && item.published <= now && now - item.published < 7 * 86400000) add(15,'Active this week');
  if (/\?|\b(how to|ask hn|alternative|recommend)\b/i.test(item.title)) add(15,'Question or comparison');
  if (item.source === 'podcasts' && p.channels.includes('pitch')) add(10,'Potential guest fit');
  if (item.source === 'podcasts' && (!item.published || item.published < now - 180 * 86400000))
    add(-10,'Check whether this show is still active');
  if (!topic && !competitor && !audience && item.source !== 'owner') reasons.push('Indirect match · verify relevance');
  return { ...item, score: Math.min(score,100), reasons };
}
function rows(value: unknown) {
  if (!Array.isArray(value)) throw new Error('Missing results.');
  return value.slice(0, 16).map(record);
}
export function opportunities(source: GrowthSource, raw: unknown, p: GrowthProfile, now: number, feed?:string): GrowthOpportunity[] {
  if(source==='feed' && feed && p.feeds?.includes(feed)) return rows(raw).flatMap(row=>{
    const title=clean(row.title,180);
    if(!title) return [];
    return [rankOpportunity(p,{source,feed,title,excerpt:clean(row.excerpt),url:link(row.url),
      ...(typeof row.published==='number' && Number.isFinite(row.published)&&{published:row.published})},now)];
  });
  if (source === 'forum') {
    const host = forumHost(p.forum?.host);
    const posts = rows(record(raw).posts);
    return rows(record(raw).topics).flatMap(row => {
      const id = idOf(row.id);
      const title = clean(row.title,180);
      if (!id || !title || row.closed || row.archived || row.visible === false) return [];
      const published = Date.parse(clean(row.last_posted_at));
      const excerpt = clean(posts.find(post => idOf(post.topic_id) === id)?.blurb);
      return [rankOpportunity(p,{source,title,excerpt,url:'https://'+host+'/t/'+id,thread:id,
        ...(Number.isFinite(published) && { published })},now)];
    });
  }
  if (source === 'github') return rows(record(raw).items).flatMap(row => {
    const title = clean(row.title,180);
    // An issue a program opened has nobody to answer.
    if (!title || row.state !== 'open' || row.locked || row.pull_request || record(row.user).type === 'Bot') return [];
    let url: string;
    try { url = link(row.html_url); } catch { return []; }
    const project = growthProject(url);
    if (!/\/issues\/\d+$/.test(url) || !p.github?.projects.some(name => name.toLowerCase() === project)) return [];
    const published = Date.parse(clean(row.created_at));
    return [rankOpportunity(p,{source,title,url,excerpt:issueText(row.body,[...p.topics,...p.competitors]),
      ...(Number.isFinite(published) && { published })},now)];
  });
  const data = rows(source === 'hn' ? record(raw).hits : source === 'dev' ? raw : record(raw).results);
  return data.flatMap(row => {
    const hn = source === 'hn', dev = source === 'dev';
    const id = idOf(hn ? row.objectID : dev ? row.id : row.collectionId);
    const title = clean(hn || dev ? row.title : row.collectionName, 180);
    if (!title || !id) return [];
    let url: string;
    try {
      url = hn ? hnLink(id) : link(dev ? row.url : row.collectionViewUrl);
      if (!hn && new URL(url).hostname !== (dev ? 'dev.to' : 'podcasts.apple.com')) return [];
    } catch { return []; }
    const published = Date.parse(clean(hn ? row.created_at : dev ? row.published_at : row.releaseDate));
    const excerpt = clean(hn ? row.story_text : dev ? row.description : row.artistName);
    return [rankOpportunity(p, { source, url, title, excerpt, ...(hn || dev ? { thread: id } : {}),
      ...(Number.isFinite(published) && { published }) }, now)];
  });
}
export function discussion(item: GrowthCase, raw: unknown): GrowthCase['updates'] {
  if (item.source === 'forum') {
    const stream = record(record(raw).post_stream);
    if (idOf(record(raw).id) !== item.thread || !Array.isArray(stream.stream)) throw new Error('Unexpected forum topic.');
    // Discourse returns a page of posts and the full ordered list of ids.
    // Link to newer posts outside that page without inventing a quotation.
    const posts = rows(stream.posts);
    return stream.stream.slice(-16).map(idOf).filter(Boolean).reverse().map(id => ({
      id, url:new URL('/p/'+id,item.url).href,
      text:clean(posts.find(row=>idOf(row.id)===id)?.cooked,260) || 'Read the new post on the forum',
    }));
  }
  const hn = item.source === 'hn';
  // DEV can put the newest reply on a late root or deep in its children.
  // Walk the bounded response without the search result page limit.
  const list = hn ? record(raw).hits : raw;
  if (!Array.isArray(list)) throw new Error('Missing comments.');
  const comments = list.map(record);
  const found: GrowthCase['updates'] = [];
  for (const row of comments) {
    if (Array.isArray(row.children)) for (const child of row.children) comments.push(record(child));
  }
  const time = (c: Record<string,unknown>) => Date.parse(clean(c.created_at)) || 0;
  if (!hn) comments.reverse().sort((a,b) => time(b) - time(a));
  for (const row of comments) {
    const id = hn ? idOf(row.objectID) : clean(row.id_code, 40);
    const text = clean(hn ? row.comment_text : row.body_html, 260);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !text || (hn && idOf(row.story_id) !== item.thread)) continue;
    found.push({ id, text, url: hn ? hnLink(id) : item.url + '#comment-' + id });
  }
  return found;
}
