import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, githubConversation, conversationLabels, growthCanDraft, growthCanWatch, growthNeedsDiscussion, growthChecks, type GrowthCase, type GrowthChannel, type GrowthCheck,
  type GrowthCommand, type GrowthWork, type GrowthProfile, type GrowthRun, type GrowthCampaign, type GrowthSummary, type GrowthView,
  type IngredientManifest,
} from '@recued/contracts';
import { decideFollowUp } from './conversation-follow-up.js';
import { conflict, growthBooks, original } from './growth-books.js';
import { propose } from './growth-proposal.js';
import { companyReview, visibleCompanies, type CompanyProvider } from './growth-company-review.js';
import type { WsClient } from '../ws-server.js';
import { growthSharing } from './growth-sharing.js';
import { discoveryHistory } from './growth-discovery.js';
import { reconcile, updateForm, type GrowthReception } from './growth-reception.js';
import { recordResult, reports } from './growth-results.js';
import * as research from './growth-research.js';
import * as standout from './growth-standout.js';
import * as follow from './growth-follow.js';
import { changeWork, nextArticle, workHold, workInput } from './growth-work.js';
import { changeIdeas, ideaMatches } from './growth-ideas.js';
import { capacity, choose, dailyReview, excluded, previewCriteria } from './growth-daily.js';
import { fields } from './resolve-request.js';
import { localDay } from './check-capability.js';
import { evaluateCriteria } from './growth-criteria.js';
import { draftInput, firstChannel, GROWTH_DRAFT_MANIFEST, modelDraft, templateDraft } from './growth-drafts.js';
import { GROWTH_SORT_MANIFEST, modelSorting, sortInput } from './growth-sorting.js';
import { addCase, checkGrowth, needsReview, nextGrowth, rehearsal, type GrowthBook } from './growth-checks.js';
import { integer, invalid, link, rankOpportunity, readGrowthProfile, text, type GrowthFetch } from './growth-sources.js';

export interface GrowthDeps {
  db: Database.Database;
  workspace: string;
  key: () => Uint8Array | null;
  installed: () => number | undefined;
  available: () => boolean;
  reads: () => boolean;
  supportsFeeds?:()=>boolean;
  supportsGithub?:()=>boolean;
  supportsGithubComments?:()=>boolean;
  supportsDesk?:()=>boolean;
  supportsCompanies?:()=>boolean;
  companySearch?:CompanyProvider | ((client:WsClient,guard:()=>void)=>CompanyProvider);
  deskContracts?:()=>{id:string;name:string}[];
  activate: () => boolean;
  ai: (model: GrowthProfile['model'], scheduled: boolean) => boolean;
  /** Run authorize after privacy preparation, immediately before provider dispatch. */
  generate: (input: Record<string,unknown>, authorize: () => void, manifest: IngredientManifest) =>
    Promise<{ body: unknown; usage?: { total_tokens: number } }>;
  fetch: GrowthFetch;
  reception?:GrowthReception;
  now?: () => number;
}
function blocked(): never {
  throw new RpcError('forbidden','Check the installed pack, server pause and permissions in Settings.',403);
}
const names: Record<GrowthCommand['action'],string[]> = {
  share:['contract_id','access','scope'], company:['change'], propose:['change'],
  research:['change'],
  standout:['change'],
  follow:['change'],
  get: [], conversation:['id','change'], reception:['change'], outcome:['entry','corrects'], advice:['decision'], work:['work','change'], library:['change'], choose: ['decision'], rehearse: ['profile'], save: ['profile'], start: [], pause: [], resume: [], manual: [], acknowledge: [],
  clear: [], run: ['check'], capture: ['title','url','excerpt'], watch: ['id'], unwatch: ['id'], dismiss: ['id'],
  reviewed: ['id'], follow_up: ['id','days'], result: ['id','note'], draft: ['id','channel'],
  edit: ['id','channel','title','text'], completed: ['id','channel','note'],
};
function checkCommand(raw: GrowthCommand) {
  if (!raw || typeof raw.action !== 'string' || !Object.hasOwn(names, raw.action))
    return invalid('Choose a private review action.');
  fields(raw,raw.action === 'get' ? ['action','campaign'] : ['action','campaign','revision',...names[raw.action]]);
}

function currentReview(b:GrowthBook,now:number,reads:boolean) {
  if(!b.profile?.review || !b.desk) return;
  const daily=dailyReview(b,b.profile,now,reads);
  // Keep the suggestions getter lazy when only the campaign count is needed.
  return Object.assign(daily,{followView:follow.present(b,b.profile,now,reads)});
}

function summarize(deps:GrowthDeps,b:GrowthBook,binding:number|undefined,now:number,daily?:ReturnType<typeof currentReview>):GrowthSummary {
  if (binding === undefined) return {state:b.profile ? 'unavailable' : 'setup',ready:0};
  const state = !b.profile ? 'setup' : b.binding === binding ? b.mode : 'changed';
  const times = Object.values(b.next);
  const issue = state === 'changed' ? 'Pack changed. Review and save Setup to reconnect.'
    : b.lease && b.lease<=now ? 'A run was interrupted. Review history before trying again.'
      : b.notice ? b.history[0]?.issues[0] : undefined;
  if(b.profile?.review && b.desk) daily??=currentReview(b,now,deps.available() && deps.reads());
  const due=new Set(daily?.followView.items.filter(i=>i.due).map(i=>i.work));
  const pending=daily?.work.filter(w=>!w.closed && (due.has(w.id) || (w.due && w.due<=now) ||
    (w.route && w.route.policy!=='human' && !daily.results?.some(e=>e.work===w.id) &&
      workHold(b,b.profile!,w,deps.available() && deps.reads()))));
  return { state, ready: daily ? daily.attention.length+daily.groups.filter(g=>g.shortlist).length+(pending?.length??0)
    : b.cases.filter(c => needsReview(c,now)).length,
    ...(b.profile && { business: b.profile.business }), ...(issue && { issue }),
    ...(b.notice && { notice: b.notice }), ...(state === 'active' && times.length && { next: Math.min(...times) }) };
}

function campaignName(p:GrowthProfile) {
  return p.campaignName ?? p.business;
}

export function createGrowth(deps:GrowthDeps) {
  const clock=deps.now??Date.now;
  const books=growthBooks(deps.db,deps.workspace,()=>deps.key()??blocked(),clock);
  const sharing=growthSharing(deps,books,clock);
  const companies=companyReview(clock,deps.fetch);
  const open=(id:string,creating=false)=>createReview(deps,books,id,creating,sharing,companies);
  function campaigns(binding:number|undefined) {
    return books.list().map(({id,book})=>{
      const status=summarize(deps,book,binding,clock());
      const name=campaignName(book.profile!);
      const item:GrowthCampaign={id,name,state:status.state,ready:status.ready,
        attention:!!(status.issue||status.notice),...(status.next&&{next:status.next})};
      return {item,status};
    }).sort((a,b)=>Number(b.item.attention)-Number(a.item.attention) ||
      b.item.ready-a.item.ready || a.item.name.localeCompare(b.item.name));
  }
  function summary():GrowthSummary|undefined {
    if(!deps.key()) return;
    const binding=deps.installed();
    const rows=campaigns(binding);
    if(!rows.length) return binding===undefined?undefined:{state:'setup',ready:0};
    if(binding===undefined) return {state:'unavailable',ready:0};
    if(rows.length===1) return {...rows[0]!.status,business:rows[0]!.item.name};
    const active=rows.filter(r=>r.status.state==='active');
    const times=active.flatMap(r=>r.status.next?[r.status.next]:[]);
    const issue=rows.find(r=>r.status.issue);
    const notice=rows.find(r=>r.status.notice);
    return {state:active.length?'active':rows.some(r=>r.status.state==='paused')?'paused':'manual',
      business:rows.length+' campaigns',scheduled:active.length,
      ready:rows.reduce((n,r)=>n+r.status.ready,0),...(times.length&&{next:Math.min(...times)}),
      ...(issue && {issue:issue.item.name+' · '+issue.status.issue}),
      ...(notice && {notice:notice.item.name+' · '+notice.status.notice})};
  }
  async function command(raw:GrowthCommand,requireOwner?:()=>void,client?:WsClient):Promise<GrowthView> {
    requireOwner?.();
    checkCommand(raw);
    const requested=raw.campaign===undefined?original:raw.campaign;
    const creating=requested==='new';
    if(typeof requested!=='string' || (creating&&!['get','save','rehearse','propose'].includes(raw.action)))
      return invalid('Choose an existing campaign.');
    const id=creating?randomUUID():requested;
    if(!deps.key()) blocked();
    if(!creating && id!==original && !books.open(id).revision()) conflict();
    const view=await open(id,creating).command(raw,requireOwner,client);
    requireOwner?.();
    return {...view,campaign:creating&&raw.action!=='save'?'new':id,
      campaigns:campaigns(deps.installed()).map(r=>r.item)};
  }
  async function tick(closed:()=>boolean) {
    if(closed()||!deps.available()||!deps.activate()||!deps.key()) return;
    let firstError:unknown;
    // Reopen after each await. Another tab can pause or delete any later
    // campaign while the current campaign is waiting for a provider.
    for(const id of books.due(clock())) {
      if(closed()||!deps.available()||!deps.activate()||!deps.key()) break;
      try {await open(id).tick(closed);}
      catch(error) {firstError??=error;}
    }
    if(firstError) throw firstError;
  }
  return {command,summary,tick,deskReview:sharing.deskReview,deskDecide:sharing.deskDecide,
    companyRead:sharing.companyRead,companyDecide:sharing.companyDecide};
}

function createReview(deps:GrowthDeps,books:ReturnType<typeof growthBooks>,campaign:string,creating:boolean,
  sharing:ReturnType<typeof growthSharing>, companies:ReturnType<typeof companyReview>) {
  const clock=deps.now??Date.now;
  const {read,save,clear,revision}=books.open(campaign);
  function running(b:GrowthBook) {return !!b.lease && b.lease>clock();}
  function view(b: GrowthBook): GrowthView {
    const binding = deps.installed();
    const now=clock();
    // Losing the pack does not erase the owner's review or require a new
    // install to delete it. Keep the name in the picker for safe deletion.
    if (binding === undefined) return {
      ...summarize(deps,b,binding,now), ...sharing.ownerSharing(b), revision:b.revision, cases:[], history:[], next_checks:{},
      usage:{day:'',calls:0,tokens:0}, can_read:false, can_schedule:false, running:false,
    };
    const reads=deps.available() && deps.reads();
    const daily=currentReview(b,now,reads);
    // Send these records once, in their owner-facing views.
    if(daily) {delete daily.research; delete daily.standout;}
    if(daily?.form && (!deps.available()||!deps.reception?.allowed(daily.form.endpoint,now)))
      daily.form={endpoint:daily.form.endpoint,since:daily.form.since,receipts:[],unavailable:true};
    return { ...summarize(deps,b,binding,now,daily), ...sharing.ownerSharing(b), revision: b.revision, ...(b.profile && { profile: b.profile }),
      ...(daily && {daily:{...daily,replyReporting:true,researchView:research.present(b),
        standoutView:standout.present(b,b.profile!,now,reads),
        ...reports(daily,b.profile!,now),holds:Object.fromEntries(daily.work.flatMap(w=>{
        const reason=workHold(b,b.profile!,w,reads);
        return reason?[[w.id,reason]]:[];
      })),...ideaMatches(daily,b.profile!,b.cases,reads)}}),
      cases: b.cases, history: discoveryHistory(b), usage: b.usage, next_checks: b.binding === binding ? b.next : {},
      can_propose:deps.available() && !running(b),
      ...(daily && b.binding===binding && deps.supportsCompanies?.() && {companies:{saved:visibleCompanies(b)}}),
      can_feed:deps.supportsFeeds?.()??false, can_discussions:deps.supportsFeeds?.()??false,
      can_github:deps.supportsGithub?.()??false,
      can_criteria:true, can_github_comments:deps.supportsGithubComments?.()??false,
      can_read: deps.available() && deps.reads(), can_schedule: deps.available() && deps.activate(), running: running(b) };
  }
  function assertCurrent(b: GrowthBook, scheduled: boolean, closed: () => boolean) {
    if (closed() || !deps.available() || b.binding !== deps.installed() || (scheduled && !deps.activate())) blocked();
    if (revision() !== b.revision) conflict();
  }

  async function run(b: GrowthBook, p: GrowthProfile, checks: GrowthCheck[], closed: () => boolean, scheduled: boolean,
    draft?: { item: GrowthCase; channel: GrowthChannel }|GrowthWork) {
    const now = clock();
    const deadline = now + (p.sort ? 240000 : 180000);
    let requiresRead = false;
    const guard = () => {
      assertCurrent(b,scheduled,closed);
      if (requiresRead && !deps.reads()) blocked();
      if (clock() >= deadline) conflict();
    };
    guard();
    const run: GrowthRun = { at: now, checks, scheduled, added: 0, activity: 0, notes: [], issues: [] };
    if (scheduled) b.next = { ...b.next,...Object.fromEntries(Object.entries(nextGrowth(p,now)).filter(([name]) =>
      checks.includes(name as GrowthCheck))) };
    b.lease = deadline;
    save(b);
    /** One AI call inside the owner's budget. `instead` says what they get without it, before and after the call. */
    async function ask(manifest: IngredientManifest, input: Record<string,unknown>, instead: [string,string],
      stillAllowed?: (latest: GrowthBook) => boolean, evaluations = 0) {
      if (b.usage.calls >= p.daily_calls || b.usage.tokens >= p.daily_tokens || b.usage.unknown) {
        run.notes.push('AI budget reached or usage unavailable. ' + instead[0] + '.');
        return;
      }
      if (!deps.ai(p.model,scheduled)) {
        run.issues.push('AI unavailable under your settings. ' + instead[0] + '.');
        return;
      }
      // Privacy preparation can yield. Recheck authority and persist the
      // reservation at the provider boundary, without charging a blocked call.
      let dispatched = false;
      const authorize = () => {
        guard();
        if (dispatched || !deps.ai(p.model,scheduled)) blocked();
        const reservation = read();
        if (reservation.revision !== b.revision) conflict();
        if (stillAllowed && !stillAllowed(reservation)) blocked();
        if (evaluations) {
          const total = (reservation.usage.evaluated ?? 0) + evaluations;
          if (p.criteria?.maxDaily !== undefined && total > p.criteria.maxDaily) blocked();
          reservation.usage.evaluated = total;
        }
        reservation.usage.calls++;
        reservation.usage.unknown = true;
        save(reservation);
        b.usage = reservation.usage;
        b.revision = reservation.revision;
        dispatched = true;
      };
      let answer: { body: unknown } | undefined;
      try {
        const response = await deps.generate(input,authorize,manifest);
        if (!dispatched) blocked();
        const tokens = response.usage?.total_tokens;
        if (tokens !== undefined && Number.isSafeInteger(tokens) && tokens >= 0) {
          b.usage.tokens += tokens;
          delete b.usage.unknown;
        }
        if (b.usage.unknown) run.notes.push('The provider did not report token usage. AI is on hold until tomorrow.');
        answer = response;
      } catch {
        run.issues.push(dispatched
          ? 'The model call failed. Usage is unknown, so AI is on hold until tomorrow. ' + instead[1] + '.'
          : 'AI could not start. ' + instead[1] + ' without spending a call.');
      }
      guard();
      return answer;
    }
    let attempted = false;
    async function prepare(item: GrowthCase, channel: GrowthChannel, context?: ReturnType<typeof workInput>) {
      const input=context?.profile??p;
      if (item.source !== 'owner') requiresRead = true;
      guard();
      let draft = templateDraft(input,item,channel,now,context?.route);
      if (p.model !== 'off' && !attempted) {
        attempted = true;
        const answer = await ask(GROWTH_DRAFT_MANIFEST,draftInput(input,item,channel,now,context?.route),
          ['Used local templates','Kept a local template'],context && (latest => {
            const work=latest.desk?.work.find(w=>w.id===item.id);
            return !!work && !workHold(latest,p,work,deps.reads());
          }));
        const proposed = answer && modelDraft(answer.body,input,channel,now);
        if (proposed) {
          if(context?.route.asset) proposed.text+='\n\n'+context.route.asset;
          draft = proposed;
        }
        else if (answer) run.issues.push('The model did not provide a usable, sourced draft. Kept a local template.');
      }
      const index = item.drafts.findIndex(d => d.channel === channel);
      if (index < 0) item.drafts.push(draft);
      else if (draft.author === 'model') item.drafts[index] = draft;
    }
    async function prepareWork(w:GrowthWork) {
      const context=workInput(b,p,w);
      await prepare(context.item,context.route.channel,context);
      w.draft=context.item.drafts[0]!;
      delete w.completedSteps;
      run.contribution=w.id;
      run.notes.push('Prepared a private draft for '+context.route.name+'.');
    }
    try {
      if (draft && 'cases' in draft) await prepareWork(draft);
      else if (draft) {
        await prepare(draft.item,draft.channel);
        run.notes.push('Prepared a private draft for “' + draft.item.title + '”.');
      } else await checkGrowth(b,p,run,{ now, guard, fetch: (read,term) => {
        guard();
        if (!deps.reads()) blocked();
        requiresRead = true;
        if (read==='githubComments' && (!deps.supportsGithubComments?.() || !growthNeedsDiscussion(p.criteria))) blocked();
        // Search slots and pagination can both yield after the check above.
        return deps.fetch(read,term,read==='githubComments'?undefined:p.forum?.host,guard);
      }, prepare, sort: async finds => {
        const answer = await ask(GROWTH_SORT_MANIFEST,sortInput(p,b,finds,now),
          ['Finds are ranked by words','Ranked finds by words'],
          latest=>!!latest.desk && !finds.some(c=>excluded(c,latest.desk!)),finds.length);
        const sorted = answer && modelSorting(answer.body,finds.length);
        if (answer && !sorted) run.issues.push('The model did not sort the finds. Ranked finds by words.');
        return sorted;
      }, plan:async()=>{
        const work=nextArticle(b,p,deps.reads());
        if(work) await prepareWork(work);
        return !!work;
      } });
      guard();
      if(checks.includes('performance') && b.desk?.form) {
        try {
          if(!reconcile(b.desk.form,deps.reception,now)) run.issues.push('Reception form unavailable. Check access or disconnect it.');
          else run.notes.push(b.desk.form.receipts.length+' accepted form submissions in the last 31 days since connection.');
        } catch { run.issues.push('Could not check Reception. The last review is still available.'); }
      }
      delete b.lease;
      // A response check or draft should not displace the latest search details.
      if(run.discovery) for(const prior of b.history) if(prior.discovery) delete prior.discovery.items;
      b.history = [run,...b.history].slice(0,40);
      if (run.issues.length || run.added || run.activity || run.planned || run.contribution || checks.includes('performance'))
        b.notice = run.issues[0] ?? ([run.added && run.added + (run.added === 1 ? ' new opportunity' : ' new opportunities'),run.activity && run.activity + (run.activity === 1 ? ' discussion update' : ' discussion updates'),
          run.planned && 'Article ready',run.contribution && 'Contribution ready',checks.includes('performance') && 'Performance review ready'].filter(Boolean).join(' · '));
      save(b);
    } catch (error) {
      // Never overwrite a pause, reset, or another runner's claim.
      if (deps.key()) {
        const latest = read();
        if (latest.revision === b.revision) {
          delete latest.lease;
          latest.notice = 'The check stopped before completion. Review access before running again.';
          latest.history = [{ at: now, checks, scheduled, added: 0, activity: 0, notes: [], issues: [latest.notice] },...latest.history].slice(0,40);
          save(latest);
        }
      }
      throw error;
    }
  }

  async function command(raw: GrowthCommand, requireOwner?: () => void, client?:WsClient): Promise<GrowthView> {
    // A paired device can lose its authority during a long manual run.
    const closed = () => { requireOwner?.(); return false; };
    const binding = deps.installed();
    const b = read();
    if (binding===undefined && !b.profile && (raw.action!=='get' || creating || !books.list().length)) blocked();
    const now = clock();
    if (raw.action === 'get') return view(b);
    if (b.revision !== raw.revision) conflict();
    if (raw.action === 'clear') {
      return view(clear(b));
    }
    if (raw.action === 'share') {
      sharing.changeShare(b,raw);
      save(b);
      return view(b);
    }
    if (binding === undefined) return blocked();
    if (raw.action === 'pause' || raw.action === 'manual') {
      if (!b.profile || (raw.action === 'pause' && b.mode !== 'active')) conflict();
      delete b.lease;
      b.next = {};
      b.mode = raw.action === 'pause' ? 'paused' : 'manual';
      save(b);
      return view(b);
    }
    if (running(b)) conflict();
    delete b.lease;
    if (raw.action === 'propose') {
      // A description works locally, even on a new campaign with no saved revision.
      const check=()=>{
        requireOwner?.();
        if (!deps.available() || !deps.key() || deps.installed()!==binding) blocked();
        if ((revision()??0)!==b.revision) conflict();
      };
      check();
      const proposal=await propose(raw.change,()=>{check(); if(!deps.reads()) blocked();});
      check();
      return {...view(b),proposal};
    }
    if (raw.action === 'rehearse' || raw.action === 'save') {
      const p = readGrowthProfile(raw.profile);
      if(campaign!==original && (!p.review || !p.campaignName)) invalid('Enter a campaign name and choose the daily review.');
      if(books.list().some(({id,book})=>id!==campaign && campaignName(book.profile!).normalize('NFKC').toLowerCase()===
        campaignName(p).normalize('NFKC').toLowerCase())) invalid('Choose a different campaign name.');

      if((p.feeds?.length||p.discussions?.length)&&!deps.supportsFeeds?.()) invalid('Install Marketing & Audience Growth version 2 to read feeds.');
      if(p.github&&!deps.supportsGithub?.()) invalid('Install Marketing & Audience Growth version 3 to search GitHub issues.');
      if(growthNeedsDiscussion(p.criteria)&&!deps.supportsGithubComments?.())
        invalid('Install Marketing & Audience Growth version 4 to check GitHub comments.');
      const next = nextGrowth(p,now);
      if (raw.action === 'rehearse') return { ...view(b), profile: p, next_checks: next, sample: rehearsal(p,now),
        criteria_preview:previewCriteria(b,p,now) };
      if (b.desk && !p.review) invalid('Keep the new review enabled to preserve your choices.');
      if (p.review) b.desk ??= {since:now,work:[],blocked:[],muted:[]};
      delete b.desk?.searches;
      delete b.inspectedThrough;
      if ((b.cases.length || b.profile?.review) && b.profile && b.profile.website !== p.website)
        invalid('Create a new campaign for a different website. This review keeps its existing work.');
      for (const item of b.cases) {
        const host = new URL(item.url).hostname.replace(/\.$/,'');
        if (item.source === 'owner' && (b.profile?.forum?.host === host || p.forum?.host === host)) item.forum_link = true;
      }
      if(b.desk) for(const w of b.desk.work) if(w.route && !w.closed && workHold(b,p,w,true)) w.invalidated=true;
      if(b.desk && JSON.stringify(b.profile?.review?.steps)!==JSON.stringify(p.review?.steps))
        for(const w of b.desk.work) delete w.completedSteps;
      // A saved observation of "you replied" describes only the account it was checked against.
      if (b.profile?.criteria?.login?.toLowerCase()!==p.criteria?.login?.toLowerCase()) {
        for (const c of [...b.cases,...b.desk?.aside??[],...b.desk?.archive??[]]) delete c.issue?.discussion?.contacted;
      }
      if (p.criteria || b.profile?.criteria) {
        for (const c of [...b.cases,...b.desk?.aside??[]]) {
          if (c.source==='owner') continue;
          delete c.preference;
          if (p.criteria) {
            const match=evaluateCriteria(c,p.criteria,now);
            if (match.accepted && match.bonus) c.preference=match.bonus;
          }
        }
      }
      // Setup can change which public topics and sources the contract would see.
      delete b.shares;
      delete b.companyShares;
      b.profile = p;
      b.binding = binding;
      b.mode = 'manual';
      b.next = {};
      for (const item of b.cases) if (item.watching && !growthCanWatch(item,p)) {
        item.watching = false;
        delete b.baseline[item.id];
      }
      const day = localDay(now,p.zone);
      if (b.usage.day < day) b.usage = { day, calls: 0, tokens: 0 };
      save(b);
      return view(read());
    }
    const p = b.profile;
    if (!p || b.binding !== binding) return conflict();
    if (raw.action === 'company') {
      const guard=()=>{
        assertCurrent(b,false,closed);
        if (!deps.key() || !p.review || !b.desk || !deps.supportsCompanies?.()) blocked();
      };
      guard();
      const authorize=()=>{guard(); if(!deps.reads()) blocked();};
      const provider=typeof deps.companySearch==='function' ? client && deps.companySearch(client,authorize) : deps.companySearch;
      const present=await companies(b,campaign,raw.change,provider??{},deps.reads,guard,client?.client_token_id);
      guard();
      if (present) {
        const latest=read();
        const current=view(latest);
        return {...current,companies:{...current.companies,...present(latest)}};
      }
      save(b);
      return view(read());
    }
    if (raw.action === 'research' || raw.action === 'standout' || raw.action === 'follow') {
      if (!p.review || !b.desk) return conflict();
      const reads=deps.available() && deps.reads();
      if(raw.action==='research') research.change(b,p,now,reads,raw.change);
      else if(raw.action==='standout') standout.change(b,p,now,reads,raw.change);
      else follow.change(b,p,now,reads,raw.change);
    } else if(raw.action==='reception') {
      if(!p.review || !b.desk) return conflict();
      const forms=updateForm(b.desk,deps.available()?deps.reception:undefined,raw.change,now,p.zone);
      if(forms) return {...view(b),forms};
    } else if(raw.action==='outcome') {
      if(!p.review || !b.desk) return conflict();
      recordResult(b.desk,p,now,raw.entry,raw.corrects);
    } else if(raw.action==='advice') {
      if(!p.review || !b.desk || (raw.decision!=='keep'&&raw.decision!=='dismiss')) return conflict();
      b.desk.advice={week:capacity(b.desk,p,now).week,decision:raw.decision,text:reports(b.desk,p,now).adviceText};
    } else if(raw.action==='work') {
      const w=b.desk?.work.find(w=>w.id===raw.work);
      if(!p.review || !w) return conflict();
      changeWork(b,p,w,raw.change,now,deps.available()&&deps.reads());
      if(raw.change.kind==='check') return view(b);
      if(raw.change.kind==='prepare') {
        await run(b,p,[],closed,false,w);
        return view(read());
      }
    } else if(raw.action==='library') {
      if(!p.review || !b.desk) return conflict();
      changeIdeas(b.desk,p,now,raw.change);
    } else if(raw.action==='choose') {
      if(!p.review || !b.desk) return conflict();
      choose(b,p,now,deps.available() && deps.reads(),raw.decision);
    } else if (raw.action === 'start' || raw.action === 'resume') {
      if (!deps.available() || !deps.activate() || (p.sources.length && !deps.reads())) blocked();
      if (b.mode !== (raw.action === 'start' ? 'manual' : 'paused')) conflict();
      if (!p.sources.length && !p.plan && !p.performance) invalid('Choose a discovery source or a weekly check first.');
      b.mode = 'active';
      b.next = nextGrowth(p,now);
    } else if (raw.action === 'acknowledge') {
      delete b.notice;
    } else if (raw.action === 'run') {
      if (typeof raw.check !== 'string' || !Object.hasOwn(growthChecks,raw.check)) invalid('Choose a check.');
      if (raw.check === 'plan' && !p.channels.includes('article')) invalid('Choose Articles in Setup first.');
      if ((raw.check === 'discover' || raw.check === 'responses') && p.sources.length && !deps.reads()) blocked();
      await run(b,p,[raw.check],closed,false);
      return view(read());
    } else if (raw.action === 'capture') {
      const url = link(raw.url);
      const forum = p.forum?.host === new URL(url).hostname.replace(/\.$/,'');
      const item = rankOpportunity(p,{ source: 'owner', url, ...(forum && {forum_link:true}), title: text(raw.title,180,'a title'),
        excerpt: text(raw.excerpt,350,'a description of the opportunity') },now);
      const added = addCase(b,item,now);
      if (!added) return invalid('This link is already known or the queue is full. Review existing cases.');
      const channel = firstChannel(p,added);
      if (channel && !p.review) added.drafts.push(templateDraft(p,added,channel,now));
    } else if ('id' in raw) {
      const c = b.cases.find(c => c.id === raw.id);
      if (!c || c.dismissed) return conflict();
      const event = (kind: GrowthCase['events'][number]['kind'], note: string, channel?: GrowthChannel) => {
        c.events.unshift({ at: now, kind, note, ...(channel && { channel }) });
        if (c.events.length > 30) c.events.splice(c.events.findLastIndex(e => e.kind !== 'completed'),1);
      };
      if (raw.action === 'conversation') {
        if (!p.review || !githubConversation(c.url)) invalid('Choose a GitHub conversation in the daily review.');
        const follow = decideFollowUp(c.conversation,raw.change,now,false);
        c.conversation = follow;
        c.updates = [];
        delete c.follow_up;
        if (follow.due) c.follow_up = follow.due;
        event('reviewed',conversationLabels[follow.state]);
      } else if (c.conversation && c.conversation.state!=='resolved' &&
        ['dismiss','reviewed','follow_up'].includes(raw.action)) {
        invalid('Update or resolve the conversation before clearing its reminder.');
      } else if (raw.action === 'watch' || raw.action === 'unwatch') {
        if (!growthCanWatch(c,p)) invalid('Select the source in Setup first.');
        if (raw.action === 'watch' && b.cases.filter(v => v.watching).length >= 4) invalid('Watch up to four discussions at a time.');
        c.watching = raw.action === 'watch';
        if (!c.watching) delete b.baseline[c.id];
      } else if (raw.action === 'dismiss') {
        if(b.desk?.work.some(w=>w.cases.includes(c.id))) invalid('Release this case before dismissing it.');
        c.dismissed = now;
        c.watching = false;
        delete b.baseline[c.id];
        delete c.follow_up;
        event('dismissed','Dismissed');
      } else if (raw.action === 'reviewed') {
        c.updates = [];
        delete c.follow_up;
        event('reviewed','Reviewed');
      } else if (raw.action === 'follow_up') {
        const days = integer(raw.days,1,90,'a reminder in days');
        c.updates = [];
        c.follow_up = now + days * 86400000;
        event('follow_up','Follow up in ' + days + ' days');
      } else if (raw.action === 'result') {
        // In daily review this is a private case note. Only an explicit,
        // destination-specific outcome records delivery or answers a reminder.
        event('result',text(raw.note,350,p.review?'a case note':'an outcome'));
        if (!p.review) {
          c.updates = [];
          delete c.follow_up;
        }
      } else if ('channel' in raw) {
        if (p.review) invalid('Choose a kept contribution and verify its destination first.');
        if (!p.channels.includes(raw.channel) || !growthCanDraft(c,raw.channel,p)) blocked();
        const existing = c.drafts.find(d => d.channel === raw.channel);
        if (raw.action === 'draft') {
          if (c.source !== 'owner' && !deps.reads()) blocked();
          if (existing && (existing.author !== 'template' || p.model === 'off'
            || c.events.some(e => e.kind === 'completed' && e.channel === raw.channel))) conflict();
          await run(b,p,[],closed,false,{ item: c, channel: raw.channel });
          return view(b);
        }
        if (!existing || c.events.some(e => e.kind === 'completed' && e.channel === raw.channel)) conflict();
        if (raw.action === 'edit') {
          existing.title = text(raw.title,240,'a title');
          existing.text = text(raw.text,10000,'draft text');
          existing.author = 'owner';
          existing.at = now;
        } else {
          event('completed',text(raw.note,350,'where you used this draft'),raw.channel);
          c.updates = [];
          c.follow_up = now + 3 * 86400000;
        }
      }
    } else return conflict();
    save(b);
    return view(b);
  }

  async function tick(closed: () => boolean) {
    const now = clock();
    if (closed() || !deps.available() || !deps.key() || !deps.activate()) return;
    const b = read();
    if (!b.profile || b.mode !== 'active' || running(b)) return;
    if (b.binding !== deps.installed()) {
      b.mode = 'paused';
      b.next = {};
      save(b);
      return;
    }
    const checks = (Object.keys(b.next) as GrowthCheck[]).filter(k => b.next[k]! <= now);
    if (checks.length) await run(b,b.profile,checks,closed,true);
  }
  return { tick, command };
}
export type GrowthService = ReturnType<typeof createGrowth>;
