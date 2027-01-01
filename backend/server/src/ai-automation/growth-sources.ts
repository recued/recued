import {
  githubDiscussionFeed, githubDiscussionProject, githubDiscussionUrl,
  GROWTH_PACK, RpcError, growthRejections, growthGoals, growthMetrics, growthChannels, growthProject, growthSources, isChatModelSourceId,
  type GrowthCase, type GrowthIssue, type GrowthPlan, type GrowthOpportunity, type GrowthProfile, type GrowthSource,
} from '@recued/contracts';
import { resolveKernelClosedKindOpStep } from '@recued/recipes';
import { RECORDS_NON_OWNER_CONTRACT_REFUSAL } from '../records/non-owner-exposure.js';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { RecipeStore } from '../recipe-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import { feedAddress, readPublicFeed } from '../http-toolkit/public-feed.js';
import { publicFetch } from '../http-toolkit/public-fetch.js';
import { commentCount, commentLimit, githubCommentsId, githubIssue, readIssueComments, validIssueRecipe } from './growth-github.js';
import { fields } from './resolve-request.js';
import { readCriteria } from './growth-criteria.js';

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
function githubProjects(raw: unknown, all:boolean) {
  const wrong = 'Enter one to five public GitHub projects as owner/name.';
  if (!Array.isArray(raw) || (!raw.length && !all) || raw.length > 5) return invalid(wrong);
  const names = raw.map(v => text(v,160,'a GitHub project').replace(/^(https:\/\/)?(www\.)?github\.com\//i,'').replace(/(\.git)?\/?$/,''));
  if (names.some(n => !/^[a-z\d](?:-?[a-z\d]){0,38}\/[\w.-]{1,100}$/i.test(n))) return invalid(wrong);
  return names.filter((n,i) => names.findIndex(other => other.toLowerCase() === n.toLowerCase()) === i);
}
// A Discussions URL pasted in the original Atom box still belongs to one
// repository. It cannot add a fourth one or turn its links into ordinary articles.
function feedProject(address: string) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/discussions\.atom(?:\?.*)?$/i.exec(address);
  if (match) return githubDiscussionProject(match[1]!) ?? invalid('Check the GitHub Discussions feed address.');
}
function readFeeds(feeds: unknown = [], discussions: unknown = []) {
  const limit = 'Choose up to three GitHub Discussions repositories.';
  if (!Array.isArray(feeds) || feeds.length > 3) return invalid('Choose up to three public feeds.');
  if (!Array.isArray(discussions) || discussions.length > 3) return invalid(limit);
  if (!feeds.length && !discussions.length) return invalid('Add a public feed or a GitHub Discussions repository.');
  const projects = new Set<string>();
  for (const raw of discussions) {
    const project = typeof raw === 'string' && githubDiscussionProject(raw);
    if (!project) return invalid('Enter a GitHub Discussions repository as owner/name or its GitHub address.');
    projects.add(project);
  }
  const addresses = new Set<string>();
  for (const raw of feeds) {
    try { addresses.add(feedAddress(raw)); }
    catch { return invalid('Use a public HTTPS feed address without credentials.'); }
  }
  const all = new Set(projects);
  for (const address of addresses) {
    const project = feedProject(address);
    if (project) all.add(project);
  }
  if (all.size > 3) return invalid(limit);
  return {
    ...(addresses.size && {feeds:[...addresses]}),
    ...(projects.size && {discussions:[...projects]}),
  };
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
    'evidence','model','daily_calls','daily_tokens','time','zone','responses','plan','performance','review','feeds','discussions','github','sort','criteria']);
  const review = p.review === undefined ? undefined : readPlan(p.review);
  const topics = list(p.topics, 3, 'topics');
  const channels = choices(p.channels, growthChannels);
  const sources = choices(p.sources, growthSources);
  const hasFeeds = sources.includes('feed');
  if (hasFeeds && !review) return invalid('Choose the daily review to read public feeds or GitHub Discussions.');
  if (!hasFeeds && (p.feeds !== undefined || p.discussions !== undefined))
    return invalid('Select publication feeds or GitHub Discussions first.');
  const publications = hasFeeds ? readFeeds(p.feeds,p.discussions) : {};
  const forum = sources.includes('forum') ? fields(p.forum,['host','replies']) : undefined;
  const github = sources.includes('github') ? fields(p.github,['projects','replies','all']) : undefined;
  if (!github && p.github !== undefined) return invalid('Select GitHub issues first.');
  if (github?.all !== undefined && github.all !== true) return invalid('Choose a GitHub search scope.');
  if (!review && (github?.all || p.criteria !== undefined)) return invalid('Choose the daily review to set discovery criteria.');
  const criteria=p.criteria===undefined?undefined:readCriteria(p.criteria);
  if (!github && criteria && [criteria.state,criteria.stateMode,criteria.activeHours,criteria.activityMode,criteria.minReplies,criteria.maxReplies,criteria.repliesMode,
    criteria.human,criteria.maintainer,criteria.contacted,criteria.solved,criteria.login].some(v=>v!==undefined))
    return invalid('Select GitHub issues to use GitHub filters.');
  const projects=github?githubProjects(github.projects,github.all===true):[];
  if (github?.replies && !projects.length) return invalid('List the GitHub projects where you checked the rules for replies.');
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
    ...(github && { github: {projects,replies:flag(github.replies),...(github.all===true&&{all:true as const})} }),
    ...(criteria && Object.keys(criteria).length && {criteria}),
    ...(p.sort === true && { sort: true as const }),
    ...publications, topics, competitors: list(p.competitors, 2, 'competitors'), sources, channels, evidence, model: p.model,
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
export type GrowthRead = keyof typeof reads|'feed'|'githubComments';
/** A failed read in words the owner can act on. */
export class GrowthReadError extends Error {}
export type GrowthFetch = (read: GrowthRead, term: string, host?: string, guard?:()=>void) => Promise<unknown>;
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
const deskRecipes = ['read-audience-review', 'decide-audience-find'] as const;
const companyRecipes = ['read-audience-companies', 'decide-audience-company'] as const;
const staffOnly = {
  id: 'staff_only', transform: 'template', template: 'staff', fail_on: RECORDS_NON_OWNER_CONTRACT_REFUSAL,
  fail_reason: 'Use an app key the campaign owner has granted access to. The owner can review campaigns in Automation.',
};

/** D-438. Even listing campaigns must pass the contract check. Pin the two
 * steps as authored or as installed, including the inputs and the one result.
 * A release can stamp a newer minimum version without changing either call. */
function validDeskRecipe(store: Pick<RecipeStore, 'get'>, id: typeof deskRecipes[number] | typeof companyRecipes[number]) {
  const recipe = store.get(id);
  if (!recipe) return false;
  const { metadata, variables, steps, ...body } = recipe;
  const { name, description, tags, min_recued_version, ...settings } = record(metadata);
  if (!isDeepStrictEqual(settings, { author: 'recued-core', supported_platforms: [], budget_ms: 30000 })) return false;
  if (!isDeepStrictEqual(body, {
    recipe_id: id, version: 1, ttl: 0, chat_exposed: false, requires: [], depends_on: [],
    output: { render: [{ type: 'json', source: 'step.answer' }] },
  })) return false;
  const decide = id === 'decide-audience-find' || id === 'decide-audience-company';
  const inputs = {
    campaign: { type: 'string' },
    ...(decide ? { revision: { type: 'number' }, id: { type: 'string' },
      decision: { type: 'enum', options: id === 'decide-audience-company' ? ['keep','dismiss'] : ['keep', ...Object.keys(growthRejections)] } } : {}),
  };
  const fields = Object.fromEntries(Object.entries(record(variables)).map(([key, value]) => {
    const { label, help, ...field } = record(value);
    return [key, field];
  }));
  if (!isDeepStrictEqual(fields, inputs)) return false;
  const args = Object.fromEntries(Object.keys(inputs).map(key => [key, '{{config.' + key + '}}']));
  const call = { id: 'answer', op: 'core.work-entity.campaign.' + (decide ? 'decide' : 'review'), args, cache: 'fresh' } as const;
  const installed = resolveKernelClosedKindOpStep(call);
  return installed !== null && (isDeepStrictEqual(steps, [staffOnly, call]) || isDeepStrictEqual(steps, [staffOnly, installed]));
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
  // Version 2 brought feeds, 3 GitHub issues, 4 their discussions, 5 Marketing Desk and 6 company research.
  const version = (row = inventory()) => Number(['1','2','3','4','5','6'].find(v => v === row.version) ?? 0);
  const supportsGithubComments=()=>version()>=4 && validIssueRecipe(recipes.get(githubCommentsId));
  function installed(row: Record<string, unknown>) {
    const v = version(row);
    if (row.pack_slug !== GROWTH_PACK || row.publisher !== 'recued-core' || !v || typeof row.installed_at !== 'number') return;
    const sources = (Object.keys(reads) as (keyof typeof reads)[]).filter(read => read !== 'github' || v >= 3);
    const required: string[] = sources.map(read => reads[read][0]);
    if (v >= 2) {
      if (!validFeed()) return;
      required.push(feedId);
    }
    if (v >= 4) {
      if (!validIssueRecipe(recipes.get(githubCommentsId))) return;
      required.push(githubCommentsId);
    }
    if (v >= 5) {
      if (!deskRecipes.every(id => validDeskRecipe(recipes, id))) return;
      required.push(...deskRecipes);
    }
    if (v >= 6) {
      if (!companyRecipes.every(id => validDeskRecipe(recipes, id))) return;
      required.push(...companyRecipes);
    }
    if (!isDeepStrictEqual([...recipes.listForPack(GROWTH_PACK)].sort(), required.sort())) return;
    if (sources.every(read => addressTemplate(recipes, read))) return row.installed_at;
  }
  async function readJson(read: GrowthRead, address: string, get: typeof publicFetch) {
    const github = read === 'github' || read === 'githubComments';
    // Sixteen issues or ten comments can each include up to 64 KB of text.
    const response = await get(address, { maxBytes: github ? 2_000_000 : 512000, timeoutMs: 8000, overflow: 'fail',
      maxRedirects: 0, httpsOnly: true, accept: 'application/json', userAgent: 'Recued/1.0 (audience research)' });
    if (read === 'github' && response.status === 422)
      throw new GrowthReadError('GitHub finds none of your projects. Check the names in Setup. Private projects can’t be searched.');
    if (github && (response.status === 403 || response.status === 429))
      throw new GrowthReadError(read === 'github' ? 'GitHub limits searches without an account. The next run tries again.'
        : 'GitHub limits public reads without an account. The next run tries again.');
    if (response.status !== 200) throw new Error('Public read failed.');
    return { data: JSON.parse(response.body.toString('utf8')) as unknown, paginated: !!response.headers.link };
  }
  return {
    supportsFeeds:()=>version()>=2 && validFeed(),
    supportsGithub:()=>version()>=3 && !!addressTemplate(recipes,'github'),
    supportsGithubComments,
    supportsDesk: () => {
      const row = inventory();
      return version(row) >= 5 && installed(row) !== undefined;
    },
    supportsCompanies: () => {
      const row = inventory();
      return row.version === '6' && installed(row) !== undefined;
    },
    installed: () => installed(inventory()),
    fetch: async (read: GrowthRead, term: string, host?: string, guard?:()=>void) => {
      // A pause can land while waiting for a search slot or the previous page.
      const get: typeof publicFetch = (address, options) => {
        guard?.();
        return fetchPublic(address,options);
      };
      if(read==='feed') {
        if(version()<2 || !validFeed()) throw new Error('Feed recipe unavailable.');
        return readPublicFeed(term,get);
      }
      if(read==='githubComments') return readIssueComments(term, address => {
        if (!supportsGithubComments()) throw new Error('GitHub comments recipe unavailable.');
        return readJson(read,address,get);
      });
      const template = addressTemplate(recipes, read);
      if (!template) throw new Error('Recipe unavailable.');
      if (read === 'github') await turn();
      if (read === 'forumComments' && !idOf(term)) invalid('Choose a public discussion.');
      const target = template.includes('{{config.host}}') ? template.replace('{{config.host}}',forumHost(host)) : template;
      const address = target.replace('{{step.encoded}}', new URLSearchParams([['',term]]).toString().slice(1));
      return (await readJson(read,address,get)).data;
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
/** Use only named counters on the returned page. A missing count is different from zero. */
function counters(values:Partial<Record<keyof NonNullable<GrowthOpportunity['engagement']>,unknown>>) {
  const entries=Object.entries(values).filter(([,n])=>commentCount(n)!==undefined);
  return entries.length ? {engagement:Object.fromEntries(entries)} : {};
}
const botUser = (user: Record<string,unknown>) => user.type === 'Bot' ||
  (typeof user.login === 'string' && /\[bot\]$/i.test(user.login));

/** Only publication feeds may point at articles on other sites. A GitHub feed
 * belongs to one project even when another selected project has the same topic. */
export function discoveryFeeds(p: GrowthProfile) {
  const feeds = new Map<string,string | undefined>();
  const selected = new Set(p.discussions);
  for (const address of p.feeds ?? []) {
    const project = feedProject(address);
    if (project && selected.has(project)) continue;
    if (project) selected.add(project);
    feeds.set(address,project);
  }
  for (const project of p.discussions ?? []) feeds.set(githubDiscussionFeed(project),project);
  return feeds;
}

export function opportunities(source: GrowthSource, raw: unknown, p: GrowthProfile, now: number, feed?:string): GrowthOpportunity[] {
  if (source === 'feed') {
    const feeds = discoveryFeeds(p);
    if (!feed || !feeds.has(feed)) return [];
    const project = feeds.get(feed);
    return rows(raw).flatMap(row => {
      const title = clean(row.title,180);
      if (!title || typeof row.url !== 'string') return [];
      let url: string;
      if (project) {
        const target = githubDiscussionUrl(row.url);
        if (target?.project !== project) return [];
        url = target.url;
      } else url = link(row.url);
      return [rankOpportunity(p,{source,feed,title,excerpt:clean(row.excerpt),url,
        ...(typeof row.published==='number' && Number.isFinite(row.published)&&{published:row.published})},now)];
    });
  }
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
        ...counters({replies:row.reply_count,views:row.views,likes:row.like_count}),
        ...(Number.isFinite(published) && { published })},now)];
    });
  }
  if (source === 'github') return rows(record(raw).items).flatMap(row => {
    const title = clean(row.title,180);
    const state = p.criteria?.stateMode && p.criteria.stateMode!=='require' ? 'any' : p.criteria?.state ?? 'open';
    if (!title || row.locked || row.pull_request || (row.state !== 'open' && row.state !== 'closed')
      || (state !== 'any' && row.state !== state)) return [];
    const user = record(row.user), human = p.criteria?.human;
    // Deleted or unrecognized accounts can stay in a soft search. Save the
    // uncertainty so a later change to Require cannot count them as people.
    const bot = botUser(user) ? true : user.type === 'User' ? false : undefined;
    if (bot && human === undefined) return [];
    if (bot === undefined && p.criteria && human !== 'prefer' && human !== 'ignore') return [];
    const target = githubIssue(row.html_url);
    if (!target || !p.github) return [];
    const { url } = target, project = growthProject(url);
    if (p.github.all !== true && !p.github.projects.some(name => name.toLowerCase() === project)) return [];
    const published = Date.parse(clean(row.created_at));
    const updated = Date.parse(clean(row.updated_at)), comments = commentCount(row.comments);
    const issue: GrowthIssue = { state:row.state, ...(bot !== undefined && { bot }), ...(Number.isFinite(updated) && { updated }), ...(comments !== undefined && { comments }) };
    return [rankOpportunity(p,{source,title,url,issue,excerpt:issueText(row.body,[...p.topics,...p.competitors]),
      ...counters({comments,reactions:record(row.reactions).total_count}),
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
      ...(hn ? counters({points:row.points,comments:row.num_comments})
        : dev ? counters({comments:row.comments_count,reactions:row.public_reactions_count}) : {}),
      ...(Number.isFinite(published) && { published }) }, now)];
  });
}
// Look for an affirmative statement by the person who opened the issue. A
// maintainer saying "fixed", a quote or a thank-you on its own isn't confirmation.
function confirmsFix(body: string) {
  const words = body.replace(/<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,' ')
    .split('\n').filter(line => !/^\s*>|^(?: {4}|\t)/.test(line)).join(' ').replace(/\s+/g,' ').toLowerCase();
  if (/\?|\b(?:not|no|never|but|still|however|unresolved|again|if|thought)\b|n['’]t\b/.test(words)) return false;
  return words.split(/[.!;,]+/).some(sentence => {
    const line = sentence.trim().replace(/^(?:thanks|thank you|i can confirm|confirmed) /,'')
      .replace(/ (?:thanks|thank you|for me|now)$/,'');
    return /^(?:(?:this|that|it|i|the (?:fix|patch|workaround|issue|problem)) (?:is |has |has been |was |now )?)?(?:fixed|solved|resolved)(?: (?:it|this|(?:my|the) (?:issue|problem)))?$/.test(line)
      || /^(?:that|this|it|the (?:fix|patch|workaround)) (?:now )?(?:works|worked|did the trick)$/.test(line)
      || /^(?:works|working) (?:now|for me)$/.test(sentence.trim());
  });
}

const login = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const maintainers = new Set(['OWNER','MEMBER','COLLABORATOR']);
const otherRoles = new Set(['CONTRIBUTOR','FIRST_TIMER','FIRST_TIME_CONTRIBUTOR','MANNEQUIN','NONE']);

/** The flags describe observations in the public comments, never the issue's
 * state. An unseen comment could change a negative, but cannot erase a sighting. */
export function issueComments(raw: unknown, owner?: string): GrowthIssue['discussion'] {
  const sample = record(raw);
  const list = Array.isArray(raw) ? raw : sample.comments;
  if (!Array.isArray(list)) throw new Error('Missing GitHub comments.');
  const author = login(sample.author), me = login(owner);
  let partial = sample.partial === true || list.length > commentLimit;
  let maintainer = false, contacted = false, solved = false, knownRoles = true;
  const excerpts: string[] = [];
  for (const entry of list.slice(-commentLimit).reverse()) {
    const row = record(entry), user = record(row.user), who = login(user.login);
    const body = typeof row.body === 'string' ? row.body : '';
    if (!who || !body.trim()) partial = true;
    const excerpt = clean(body,200);
    if (excerpt && excerpts.length < 4) excerpts.push(excerpt);
    if (botUser(user)) continue;
    const role = row.author_association;
    if (typeof role === 'string' && maintainers.has(role)) maintainer = true;
    else if (typeof role !== 'string' || !otherRoles.has(role)) knownRoles = false;
    if (me && who === me) contacted = true;
    if (author && who === author && confirmsFix(body)) solved = true;
  }
  return {
    text: excerpts.join('\n'),
    ...(partial && { partial }),
    ...((maintainer || (!partial && knownRoles)) && { maintainer }),
    ...(me && (contacted || !partial) && { contacted }),
    ...((solved || (!partial && (author || !list.length))) && { solved }),
  };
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
