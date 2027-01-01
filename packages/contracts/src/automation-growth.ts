import type { ChatModelSourceId } from './chat.js';
import type { GrowthResearchChange, GrowthResearchData, GrowthResearchView } from './growth-research.js';
import type { GrowthStandoutChange, GrowthStandoutData, GrowthStandoutView } from './growth-standout.js';
import type { GrowthFollowChange, GrowthFollowData, GrowthFollowView } from './growth-follow.js';

export const GROWTH_PACK = 'marketing-audience-growth';
export const growthSources = {
  hn: 'Hacker News', dev: 'DEV', forum: 'Discourse', github: 'GitHub issues', podcasts: 'Apple Podcasts (US)', feed:'Publication feeds',
} as const;
/** What the owner could do with a find. AI may propose one. The owner decides. */
export const growthPiles = {
  answer: 'Answer it there', write: 'Write to them', make: 'Make something', share: 'Share what you have', none: 'Set aside',
} as const;
export const growthChannels = {
  reply: 'Community reply', pitch: 'Creator pitch', article: 'Article',
} as const;
export const growthChecks = {
  discover: 'Find opportunities', responses: 'Check discussions', plan: 'Plan an article', performance: 'Review performance',
} as const;
export type GrowthSource = keyof typeof growthSources;
export type GrowthChannel = keyof typeof growthChannels;
export type GrowthCheck = keyof typeof growthChecks;
export type GrowthPile = keyof typeof growthPiles;
export interface GrowthEvidence {
  url: string;
  fact: string;
}
export const growthGoals = { conversations:'Start conversations', placements:'Earn placements', inquiries:'Get inquiries', custom:'Write my own' } as const;
export const growthMetrics = {
  action:'Sent or published', reply:'Relevant reply', invitation:'Invitation', placement:'Placement',
  inquiry:'Relevant inquiry', milestone:'Custom result',
} as const;
export interface GrowthTarget {
  kind: keyof typeof growthMetrics;
  label?: string;
  target: number;
}
export interface GrowthPlan {
  objective?: string;
  steps?: string[];
  success?: GrowthTarget;
  goal: keyof typeof growthGoals;
  capacity: number;
}
export type GrowthPreference = 'require'|'prefer'|'exclude'|'ignore';
/** Local checks against the public finds of one campaign. Only instructions go to the sorter. */
export interface GrowthCriteria {
  createdDays?: number;
  ageMode?: GrowthPreference;
  keywords?: { text:string; mode:GrowthPreference }[];
  language?: string;
  languageMode?: GrowthPreference;
  instructions?: string;
  /** Number of finds sent to the sorter per local day, separate from call and token budgets. */
  maxDaily?: number;
  /** GitHub issue filters. Unknown discussion facts are distinct from false. */
  state?: 'open'|'closed'|'any';
  stateMode?: GrowthPreference;
  activeHours?: number;
  activityMode?: GrowthPreference;
  minReplies?: number;
  maxReplies?: number;
  repliesMode?: GrowthPreference;
  human?: GrowthPreference;
  maintainer?: GrowthPreference;
  solved?: GrowthPreference;
  contacted?: GrowthPreference;
  login?: string;
}
export interface GrowthIssue {
  state: 'open'|'closed';
  /** Missing when the search did not identify the kind of account. */
  bot?: boolean;
  updated?: number;
  comments?: number;
  discussion?: { text:string; maintainer?:boolean; contacted?:boolean; solved?:boolean; partial?:boolean };
}
export const growthRejections = {
  answered: 'Already answered', audience: 'Wrong audience', commercial: 'Too commercial',
  nothing: 'Nothing useful to add', expertise: 'Outside our expertise',
} as const;
export type GrowthRejection = keyof typeof growthRejections;
/** Only these options require inspecting additional public pages. */
export function growthNeedsDiscussion(rules?:GrowthCriteria) {
  return !!rules && [rules.maintainer,rules.solved,rules.contacted].some(mode=>mode && mode!=='ignore');
}
export interface GrowthProfile {
  /** Absent for existing setups until the owner opts into the new review. */
  review?: GrowthPlan;
  /** Private label. Older setups use the business name. */
  campaignName?: string;
  business: string;
  website: string;
  audience: string;
  voice: string;
  topics: string[];
  competitors: string[];
  sources: GrowthSource[];
  feeds?: string[];
  /** Anonymous, per-repository Discussions feeds. Never issue search or reply permission. */
  discussions?: string[];
  forum?: { host: string; replies: boolean };
  /** "all" widens discovery only. Only listed projects can allow assisted replies. */
  github?: { projects: string[]; replies: boolean; all?: true };
  criteria?: GrowthCriteria;
  /** AI sorts new finds into piles. Absent on setups from before it. */
  sort?: true;
  channels: GrowthChannel[];
  evidence: GrowthEvidence[];
  model: ChatModelSourceId | 'off';
  daily_calls: number;
  daily_tokens: number;
  time: string;
  zone: string;
  responses: boolean;
  plan: boolean;
  performance: boolean;
}
export interface GrowthOpportunity {
  source: GrowthSource | 'owner';
  url: string;
  title: string;
  excerpt: string;
  published?: number;
  /** Counts supplied with this public result. Absence means unknown. */
  engagement?: Partial<Record<'comments'|'replies'|'points'|'reactions'|'views'|'likes',number>>;
  issue?: GrowthIssue;
  preference?: number;
  thread?: string;
  feed?: string;
  /** Retain the forum's reply policy on owner links across source changes. */
  forum_link?: true;
  score: number;
  reasons: string[];
}
export interface GrowthDraft {
  channel: GrowthChannel;
  title: string;
  text: string;
  outline?: string[];
  evidence: GrowthEvidence[];
  author: 'template' | 'model' | 'owner';
  at: number;
}
export interface GrowthSorting { pile: GrowthPile; why: string }
export interface GrowthCase extends GrowthOpportunity {
  id: string;
  opened: number;
  separate?: boolean;
  samePublisher?: string;
  feedback?: { kind:'wrong'|'covered'; article?:string; reason?:GrowthRejection };
  /** Separate from activity events, which affect ranking and follow-ups. */
  choices?: {at:number; label:string}[];
  checks?: string[];
  /** The AI's proposal and its reason. The owner's own choice is `feedback`. An open case on
   * the `none` pile is one the owner brought back. */
  sorted?: GrowthSorting;
  drafts: GrowthDraft[];
  watching: boolean;
  updates: { id: string; text: string; url: string }[];
  follow_up?: number;
  conversation?: import('./github-conversations.js').ConversationFollowUp;
  dismissed?: number;
  events: { at: number; kind: 'completed' | 'result' | 'follow_up' | 'dismissed' | 'reviewed'; channel?: GrowthChannel; note: string }[];
}
/** Owner only. A find counts once on the first source that supplied its selected version. */
export type GrowthDiscoverySource = GrowthSource | 'discussions';
export interface GrowthSourceCount {
  source: GrowthDiscoverySource;
  requests: number;
  failed: number;
  found: number;
  filtered: number;
  seen: number;
  pending: number;
  qualified: number;
  added: number;
  aside: number;
  /** Only the new cases from this search. Kept is derived from their current work. */
  ids: string[];
  kept?: number;
}
export interface GrowthFindDetail extends Pick<GrowthOpportunity,'url'|'title'|'excerpt'|'published'|'engagement'|'reasons'> {
  source: GrowthDiscoverySource;
  status: 'filtered'|'seen'|'pending'|'qualified';
  why?: string;
  id?: string;
  issue?: Pick<GrowthIssue,'state'|'updated'>;
}
export interface GrowthDiscovery {
  counts: GrowthSourceCount[];
  /** Only the latest completed search retains individual public results. */
  items?: GrowthFindDetail[];
}
export interface GrowthRun {
  discovery?: GrowthDiscovery;
  at: number;
  checks: GrowthCheck[];
  scheduled: boolean;
  added: number;
  activity: number;
  notes: string[];
  issues: string[];
  planned?: string;
  contribution?: string;
}
export type GrowthNext = Partial<Record<GrowthCheck, number>>;
export interface GrowthSummary {
  state: 'setup' | 'manual' | 'active' | 'paused' | 'changed' | 'unavailable';
  business?: string;
  scheduled?: number;
  ready: number;
  issue?: string;
  next?: number;
  notice?: string;
}
export interface GrowthCampaign {
  id: string;
  name: string;
  state: GrowthSummary['state'];
  ready: number;
  attention: boolean;
  next?: number;
}
export interface GrowthEntry {
  section: string;
  name: string;
  detail: string;
}
export interface GrowthLibrary {
  name: string;
  revision: string;
  notes: string;
  entries: GrowthEntry[];
}
export interface GrowthIdea {
  id: string;
  question: string;
  audience: string;
  entries: GrowthEntry[];
  source: string;
  revision: string;
  stale?: boolean;
  public?: { title:string; fact:GrowthEvidence };
  article?: string;
}
export interface GrowthMatch {
  idea: string;
  cases: string[];
  terms: string[];
}
/** A local suggestion with one supporting find per independent source. */
export interface GrowthProblem {
  topic:string;
  terms:string[];
  cases:string[];
  idea?:string;
}
export type GrowthIdeaChange =
  | { kind:'import'; library:GrowthLibrary }
  | { kind:'idea'; question:string; audience:string; indexes:number[]; article?:string }
  | { kind:'verify'; id:string; title:string; fact:GrowthEvidence }
  | { kind:'keep_idea'; id:string };
export type GrowthFormat='text'|'demo'|'checklist';
export interface GrowthDestination {
  name: string;
  url: string;
  audience: string;
  channel: GrowthChannel;
  format: GrowthFormat;
  /** Owner-entered public guidelines or private invitation note. Never passed to AI. */
  rules: string;
  policy: 'human'|'assisted';
  step: string;
  asset?: string;
  proof: GrowthEvidence;
}
export type GrowthWorkChange =
  | { kind:'destination'; route:GrowthDestination; additional:boolean }
  | { kind:'prepare'|'check'|'close'|'block'|'reviewed' }
  | { kind:'edit'; title:string; text:string }
  | { kind:'step'; index:number; done:boolean }
  | { kind:'remind'; days:number };
export interface GrowthWork {
  completedSteps?: number[];
  route?: GrowthDestination;
  checked?: number;
  draft?: GrowthDraft;
  due?: number;
  closed?: number;
  invalidated?: boolean;
  idea?: string;
  id: string;
  cases: string[];
  kept: number;
}
export const growthResults = {
  ...growthMetrics, pending:'Delivery uncertain', decline:'Declined', optout:'Do not contact',
  skipped:'Skipped reply', unrelated:'Ad or unrelated response',
} as const;
export const growthReplyUses = {as_written:'Posted as written', rewritten:'Rewrote and posted'} as const;
/** A reply addresses the first find. Other group members supply context only. */
export function growthReplyDraft(work?:GrowthWork) {
  return work?.route?.channel==='reply' && work.draft?.channel==='reply' && !!work.cases[0];
}
export interface GrowthResultInput {
  kind: keyof typeof growthResults;
  /** An explicit owner report on a posted reply, never inferred from draft edits. */
  replyUse?: keyof typeof growthReplyUses;
  work?: string;
  date: string;
  note: string;
  url?: string;
}
export interface GrowthResult extends GrowthResultInput {
  /** Snapshot of a custom result name, preserved across setup changes. */
  metric?: string;
  id: string;
  recorded: number;
}
export interface GrowthReport {
  days: number;
  since: string;
  /** D-436. Group posted contributions by channel and format on their action date. */
  comparisons?: {
    channel: GrowthChannel;
    format: GrowthFormat;
    complete: number;
    replied: number;
    later: number;
    unknown: number;
    pending: number;
  }[];
  rows: { name:string; counts:Partial<Record<keyof typeof growthResults,number>>; events:string[] }[];
}
export interface GrowthReceipt {
  id:string;
  at:number;
  work?:string;
}
export interface GrowthForm {
  endpoint:string;
  since:number;
  receipts:GrowthReceipt[];
  truncated?:boolean;
  unavailable?:boolean;
}
export type GrowthReceptionCommand =
  | {kind:'forms'|'disconnect'}
  | {kind:'connect'; endpoint:string}
  | {kind:'attribute'; id:string; work?:string};
export interface GrowthDesk {
  research?: GrowthResearchData;
  standout?: GrowthStandoutData;
  follow?: GrowthFollowData;
  form?: GrowthForm;
  results?: GrowthResult[];
  since?: number;
  advice?: { week:string; decision:'keep'|'dismiss'; text:string };
  library?: GrowthLibrary;
  ideas?: GrowthIdea[];
  archive?: GrowthCase[];
  /** Finds the AI put on the `none` pile, newest first. The owner can bring one back. */
  aside?: GrowthCase[];
  /** What each search brought since the setup was saved, by its label. */
  searches?: Record<string,{ useful:number; aside:number }>;
  work: GrowthWork[];
  blocked: string[];
  /** Read-only protection from other daily campaigns for the same website. */
  otherBlocks?: {domain:string;campaign:string}[];
  muted: string[];
}
export function growthPublished(d:GrowthDesk,w:GrowthWork) {
  return !!d.results?.some(r=>r.work===w.id && (r.kind==='placement'||(r.kind==='action' && w.route?.channel==='article')));
}
export function growthIdeaCovered(d:GrowthDesk,idea:GrowthIdea) {
  return !!idea.article || d.work.some(w=>w.idea===idea.id && growthPublished(d,w));
}
/** The GitHub project a link belongs to, as owner/name in lower case. */
export function growthProject(url:string) {
  const {hostname,pathname}=new URL(url);
  if(!/^(www\.)?github\.com\.?$/i.test(hostname)) return;
  return pathname.match(/^\/([\w.-]+\/[\w.-]+)(?:\/|$)/)?.[1]?.toLowerCase();
}
/** The place a link belongs to: its domain or, in Apple's podcast directory and on GitHub, the one show or project. */
export function growthSite(url:string) {
  const {hostname,pathname}=new URL(url);
  const host=hostname.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
  const part=host==='podcasts.apple.com' ? pathname.match(/\/(id\d+)\/?$/)?.[1] : growthProject(url);
  return part ? host+'/'+part : host;
}
/** A block saved for a whole directory still covers every show or project in it. */
export function growthContactBlocked(d:GrowthDesk,site:string) {
  const covers=(s:string)=>s===site || s===site.split('/')[0];
  return d.blocked.some(covers) || !!d.otherBlocks?.some(b=>covers(b.domain));
}
export interface GrowthGroup {
  cases: string[];
  origins: number;
  reasons: string[];
  proof?: number;
  step: string;
  shortlist: boolean;
}
export interface GrowthDaily extends GrowthDesk {
  researchView?: GrowthResearchView;
  standoutView?: GrowthStandoutView;
  followView?: GrowthFollowView;
  replyReporting?: true;
  problems?: GrowthProblem[];
  suggestions?: {message:string;kept:number;excluded:number;keptExcluded:number}[];
  progress?: GrowthTarget & {count:number};
  reports: GrowthReport[];
  adviceText: string;
  today: string;
  holds: Record<string,string>;
  matches: GrowthMatch[];
  suggested: number[];
  week: string;
  used: number;
  groups: GrowthGroup[];
  attention: string[];
}
export type GrowthDecision =
  | { kind:'keep'; id:string; idea?:string }
  | { kind:'reject'; id:string; reason:GrowthRejection }
  | { kind:'wrong'|'split'|'undo'|'block'|'archive'|'bring_back'; id:string }
  | { kind:'publisher'; id:string; original:string }
  | { kind:'covered'; id:string; article?:string }
  | { kind:'release'; work:string }
  | { kind:'unblock'|'mute'|'unmute'; value:string };
/** D-438. A contract sees a projection of an explicitly shared campaign.
 * Never extend GrowthCase here. Its owner notes, prompts and records are private. */
export interface GrowthDeskFind {
  id: string;
  source: GrowthSource;
  url: string;
  title: string;
  excerpt: string;
  published?: number;
  /** Keeping one item reserves the entire visible group. */
  group: string[];
}
export type GrowthDeskAccess = 'read' | 'decide';
export interface GrowthDeskCampaign { id:string; name:string; access:GrowthDeskAccess }
export type GrowthDeskReview =
  | { campaigns:GrowthDeskCampaign[] }
  | { campaign:string; name:string; access:GrowthDeskAccess; revision:number; finds:GrowthDeskFind[] };
export interface GrowthDeskDecision { campaign:string; revision:number; id:string; decision:string }
export interface GrowthDeskGrant { contract_id:string; access:GrowthDeskAccess }
export interface GrowthSharing {
  enabled:boolean;
  contracts:{id:string;name:string}[];
  grants:GrowthDeskGrant[];
}
export interface GrowthView extends GrowthSummary {
  /** Paired owner only, optional for older servers and unconfigured campaigns. */
  sharing?: GrowthSharing;
  /** Separate permission for exactly one saved sample. */
  companySharing?: GrowthSharing;
  companies?: import('./growth-companies.js').GrowthCompaniesView;
  can_propose?: boolean;
  proposal?: import('./growth-proposal.js').GrowthProposalView;
  /** Absent on servers with a single legacy review. */
  campaign?: string;
  campaigns?: GrowthCampaign[];
  daily?: GrowthDaily;
  forms?: {id:string;name:string}[];
  revision: number;
  profile?: GrowthProfile;
  next_checks: GrowthNext;
  cases: GrowthCase[];
  history: GrowthRun[];
  usage: { day: string; calls: number; tokens: number; unknown?: boolean; evaluated?: number };
  can_read: boolean;
  can_feed?: boolean;
  can_discussions?: boolean;
  can_github?: boolean;
  can_criteria?: boolean;
  can_github_comments?: boolean;
  can_schedule: boolean;
  running: boolean;
  sample?: GrowthCase[];
  /** Rehearsal only. Counts retained public finds, no additional reads. */
  criteria_preview?: { accepted:number; excluded:number; keptExcluded:number };
}
/** Only private operations. A completion is the owner's record of work elsewhere.
 * Omission always addresses the original review. "new" is a blank setup,
 * assigned a fresh server ID only on its first successful save. */
export type GrowthCommand = {campaign?: string} & (
  | { action:'share'; revision:number; contract_id:string; access:GrowthDeskAccess|'remove'; scope?:'companies' }
  | { action:'company'; revision:number; change:import('./growth-companies.js').GrowthCompanyChange }
  | { action:'propose'; revision:number; change:import('./growth-proposal.js').GrowthProposalChange }
  | { action:'research'; revision:number; change:GrowthResearchChange }
  | { action:'standout'; revision:number; change:GrowthStandoutChange }
  | { action:'follow'; revision:number; change:GrowthFollowChange }
  | { action: 'get' }
  | { action:'reception'; revision:number; change:GrowthReceptionCommand }
  | { action:'outcome'; revision:number; entry:GrowthResultInput; corrects?:string }
  | { action:'advice'; revision:number; decision:'keep'|'dismiss' }
  | { action:'work'; revision:number; work:string; change:GrowthWorkChange }
  | { action:'library'; revision:number; change:GrowthIdeaChange }
  | { action:'choose'; revision:number; decision:GrowthDecision }
  | { action: 'rehearse' | 'save'; revision: number; profile: GrowthProfile }
  | { action: 'start' | 'pause' | 'resume' | 'manual' | 'acknowledge' | 'clear'; revision: number }
  | { action: 'run'; revision: number; check: GrowthCheck }
  | { action: 'capture'; revision: number; title: string; url: string; excerpt: string }
  | { action: 'watch' | 'unwatch' | 'dismiss' | 'reviewed'; revision: number; id: string }
  | { action:'conversation'; revision:number; id:string; change:import('./github-conversations.js').ConversationChange }
  | { action: 'follow_up'; revision: number; id: string; days: number }
  | { action: 'result'; revision: number; id: string; note: string }
  | { action: 'draft'; revision: number; id: string; channel: GrowthChannel }
  | { action: 'edit'; revision: number; id: string; channel: GrowthChannel; title: string; text: string }
  | { action: 'completed'; revision: number; id: string; channel: GrowthChannel; note: string });

import { githubDiscussionFeed, githubDiscussionUrl } from './github-conversations.js';

export function growthDiscussion(item:GrowthOpportunity, profile:GrowthProfile) {
  if (item.source!=='feed' || !item.feed) return false;
  const thread=githubDiscussionUrl(item.url);
  return !!thread && !!profile.discussions?.includes(thread.project) && githubDiscussionFeed(thread.project)===item.feed;
}

const listed = (item: GrowthOpportunity, profile: GrowthProfile) =>
  profile.github?.projects.some(name => name.toLowerCase() === growthProject(item.url)) === true;

export function growthSourceSelected(item: GrowthOpportunity, profile: GrowthProfile) {
  return item.source === 'owner' || (profile.sources.includes(item.source)
    && (item.source !== 'feed' || (!!item.feed && (profile.feeds?.includes(item.feed)===true || growthDiscussion(item,profile))))
    && (item.source !== 'github' || profile.github?.all || listed(item,profile))
    && (item.source !== 'forum' || profile.forum?.host === new URL(item.url).hostname));
}

export function growthCanWatch(item: GrowthOpportunity, profile: GrowthProfile) {
  return !!item.thread && item.source !== 'owner' && growthSourceSelected(item,profile);
}

export function growthCanDraft(item: GrowthOpportunity, channel: GrowthChannel, profile: GrowthProfile): boolean {
  if (!growthSourceSelected(item,profile)) return false;
  const host = new URL(item.url).hostname.replace(/\.$/,'');
  if (item.source==='feed' && channel==='reply') return false;
  // An issue is no place for a pitch, and each project has its own rules on comments written with AI.
  if (channel !== 'article' && (item.source === 'github' || growthProject(item.url)))
    return channel === 'reply' && listed(item,profile) && profile.github?.replies === true;
  if (item.source === 'hn' || /(^|\.)news\.ycombinator\.com$/.test(host)) return channel === 'article';
  if (channel === 'reply' && (item.source === 'forum' || item.forum_link || profile.forum?.host === host)
    && (!profile.forum?.replies || profile.forum.host !== host)) return false;
  if (channel === 'reply' && (item.source === 'dev' || item.source === 'podcasts'
    || /(^|\.)(dev\.to|podcasts\.apple\.com)$/.test(host))) return false;
  return true;
}
