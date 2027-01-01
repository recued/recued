import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GrowthCommand, GrowthDeskAccess, GrowthDeskDecision, GrowthProfile, GrowthView } from '@recued/contracts';
import { cleanUp, fixture, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import { createAutomationRequests } from '../automation-requests.js';
import { createGrowth, type GrowthDeps } from '../growth.js';
import { makeAutomationRequestHandlers } from '../request-rpc-handler.js';

afterEach(cleanUp);

const reviewer = 'ctr_review', editor = 'ctr_editor';
const profile: GrowthProfile = {
  campaignName:'Hotel rota', business:'Private pilot', website:'https://example.org', audience:'Hotels', voice:'Plain English',
  topics:['rostering'], competitors:[], sources:['hn','dev'], channels:['article'],
  evidence:[{fact:'Internal export figures',url:'https://example.org/owner-only'}],
  review:{goal:'custom',objective:'Find pilot customers for payroll',steps:['Check private rates'],capacity:1},
  model:'off', daily_calls:0, daily_tokens:0, time:'08:00', zone, responses:false, plan:false, performance:false,
};
const payroll = {objectID:'41',title:'Ask HN: Rostering and payroll?',story_text:'Can I export weekly hours?',created_at:new Date(start).toISOString()};
const hour = 3_600_000;
const swaps = {objectID:'42',title:'Rostering for overnight swaps?',story_text:'Who should approve a swap?',
  created_at:new Date(start-12*hour).toISOString()};
const article = {id:27,title:'Rostering and swaps',url:'https://dev.to/writer/rota',description:'An open question',
  published_at:new Date(start).toISOString()};
const version = (v:GrowthView) => ({campaign:v.campaign!,revision:v.revision});

function denial(request:()=>unknown) {
  try { request(); } catch (error) {
    expect(error).toMatchObject({code:'forbidden'});
    return (error as Error).message;
  }
  throw new Error('Expected the contract to be denied');
}

async function setup() {
  const f = fixture();
  const access = {now:start,reads:true,supportsDesk:true,binding:start as number|undefined,
    contracts:[{id:reviewer,name:'Reviewer'},{id:editor,name:'Editor'}]};
  const fetch = vi.fn<GrowthDeps['fetch']>(async read => {
    if (read==='hn') return {hits:[{...payroll,points:18},swaps,{objectID:'43',title:'A sourdough recipe'}]};
    if (read==='dev') return [article];
    throw new Error('Unexpected public read');
  });
  const generate = vi.fn<GrowthDeps['generate']>(async () => { throw new Error('No model'); });
  const deps: GrowthDeps = {
    db:f.db, workspace:'owner', key:()=>f.key, now:()=>access.now, installed:()=>access.binding,
    supportsDesk:()=>access.supportsDesk, deskContracts:()=>access.contracts, available:()=>true, reads:()=>access.reads,
    activate:()=>true, ai:()=>false, generate, fetch,
  };
  const service = createAutomationRequests({
    db:f.db, work:f.work, workspace:'owner', key:deps.key, now:()=>access.now, zone:()=>zone, growth:createGrowth(deps),
    owner:client=>{ if (client.instance_id!=='owner') throw new Error('Unpaired'); }, mayRead:()=>true, allow:()=>true,
  });
  const rpc = makeAutomationRequestHandlers(service)!.handlers['ai_automation.request.growth'];
  const owner = async (cmd:GrowthCommand, instance_id='owner'):Promise<GrowthView> =>
    rpc(cmd,{ws:null,realm:'test',instance_id,client_kind:'webclient',display_name:'Owner',connected_at:start}) as Promise<GrowthView>;
  const discover = async (name?:string) => {
    const saved = await owner({action:'save',revision:0,...(name && {campaign:'new'}),profile:name?{...profile,campaignName:name}:profile});
    return owner({action:'run',...version(saved),check:'discover'});
  };
  const share = (v:GrowthView,access:GrowthDeskAccess|'remove',contract_id=reviewer) =>
    owner({action:'share',...version(v),access,contract_id});

  const original = await discover();
  // A second connection sees only what the owner actually saved in SQLite.
  const desk = createGrowth({...deps,db:f.boot().db});
  const review = (campaign:string) => {
    const result = desk.deskReview(reviewer,campaign);
    if (!('finds' in result)) throw new Error('Expected a campaign review');
    expect(Number.isSafeInteger(result.revision)).toBe(true);
    expect(result.revision).toBeGreaterThan(0);
    return result;
  };
  const decide = (request:GrowthDeskDecision) => {
    const receipt = desk.deskDecide(reviewer,request);
    const fresh = review(request.campaign);
    expect(receipt).toEqual({accepted:true,revision:fresh.revision});
    expect(fresh.revision).not.toBe(request.revision);
    return fresh;
  };
  return {owner,original,discover,share,desk,review,decide,access,fetch,generate};
}

describe('D-438 · Workshop Marketing Desk and the paired campaign owner',()=>{
  it('shares just the selected campaign and public fields, with a separate grant for each contract',async()=>{
    const {owner,original,discover,share,desk,review} = await setup();
    const other = await share(original,'decide',editor);
    const second = await discover('Training');
    const campaign = second.campaign!;
    const captured = await owner({action:'capture',...version(second),url:'https://example.org/internal',
      title:'Private prospect',excerpt:'Contact the buyer after the pilot'});
    const id = captured.cases.find(c=>c.thread===payroll.objectID)!.id;
    // A private note takes a public case out of the open review.
    const annotated = await owner({action:'result',...version(captured),id:captured.cases.find(c=>c.thread===swaps.objectID)!.id,
      note:'Buyer has already called'});
    await expect(owner({action:'share',...version(annotated),contract_id:reviewer,access:'decide'},'guest')).rejects.toThrow('Unpaired');
    await expect(share(annotated,'decide','unknown')).rejects.toThrow();
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[]});
    const shared = await share(annotated,'read');
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[{id:campaign,name:'Training',access:'read'}]});
    expect(desk.deskReview(editor,'list')).toEqual({campaigns:[{id:other.campaign,name:profile.campaignName,access:'decide'}]});
    const dev = shared.cases.find(c=>c.source==='dev')!.id;
    // Only the paired owner gets engagement and filtered links, even on a shared campaign.
    expect(shared.history.find(run=>run.discovery)?.discovery?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id,engagement:{points:18}}),
      expect.objectContaining({status:'filtered',title:'A sourdough recipe'}),
    ]));
    const result = review(campaign);
    expect(result).toEqual({campaign,revision:expect.any(Number),name:'Training',access:'read',finds:expect.arrayContaining([
      {id,source:'hn',title:payroll.title,excerpt:payroll.story_text,url:'https://news.ycombinator.com/item?id=41',published:start,group:[id]},
      {id:dev,source:'dev',title:article.title,excerpt:article.description,url:article.url,published:start,group:[dev]},
    ])});
    expect(result.finds).toHaveLength(2);
    for (const contract of [reviewer,editor]) {
      for (const decision of ['keep','audience'])
        denial(()=>desk.deskDecide(contract,{campaign,revision:result.revision,id,decision}));
    }
    const missing = denial(()=>desk.deskReview(editor,'missing'));
    expect(denial(()=>desk.deskReview(editor,campaign))).toBe(missing);
    expect(denial(()=>desk.deskReview(reviewer,other.campaign!))).toBe(missing);
    expect(await owner({action:'get',campaign})).toEqual(shared);
  });

  it('keeps the public group once, charges the normal weekly capacity and shows the rejection to the owner',async()=>{
    const {owner,original,share,desk,review,decide,fetch,generate} = await setup();
    fetch.mockClear();
    const shared = await share(await share(original,'read'),'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    const pair = finds.find(row=>row.url===article.url)!;
    const single = finds.find(row=>row.title===payroll.title)!;
    expect(pair.group).toHaveLength(2);
    const next = {campaign,revision,id:single.id,decision:'audience'};
    expect(()=>desk.deskDecide(reviewer,{...next,decision:'block'})).toThrow();
    const fresh = decide({campaign,revision,id:pair.id,decision:'keep'});
    // A different find is still open, so only the stale revision can stop this reply.
    expect(()=>desk.deskDecide(reviewer,next)).toThrow(expect.objectContaining({code:'conflict'}));
    expect(fresh.finds).toEqual([single]);
    expect(()=>desk.deskDecide(reviewer,{...next,revision:fresh.revision,decision:'keep'})).toThrow();
    const done = decide({...next,revision:fresh.revision});
    expect(done.finds).toEqual([]);
    const v = await owner({action:'get',campaign});
    expect(v.revision).toBeGreaterThan(shared.revision);
    expect(v.daily?.used).toBe(1);
    expect(v.daily?.work.map(w=>w.cases.slice().sort())).toEqual([pair.group.slice().sort()]);
    expect(v.cases.find(c=>c.id===single.id)?.feedback).toEqual({kind:'wrong',reason:'audience'});
    expect(fetch).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('cannot silently keep or reject a private link through a group that also contains public results',async()=>{
    const {original,owner,share,review,desk} = await setup();
    const captured = await owner({action:'capture',...version(original),title:swaps.title,
      url:'https://example.org/ownership',excerpt:'A private request from a customer'});
    const shared = await share(captured,'decide');
    const privateId = shared.cases.find(c=>c.source==='owner')!.id;
    const mixed = shared.daily!.groups.find(g=>g.cases.includes(privateId))!;
    expect(mixed.cases).toHaveLength(3);
    const {campaign,revision,finds} = review(shared.campaign!);
    expect(finds.map(c=>c.title)).toEqual([payroll.title]);
    expect(finds[0]!.group).toEqual([finds[0]!.id]);
    for (const id of mixed.cases) {
      expect(()=>desk.deskDecide(reviewer,{campaign,revision,id,decision:'keep'})).toThrow();
      expect(()=>desk.deskDecide(reviewer,{campaign,revision,id,decision:'answered'})).toThrow();
    }
    expect(await owner({action:'get',campaign})).toEqual(shared);
  });

  it('rechecks same-site blocks and refuses a stale Keep if an unblock enlarges the visible group',async()=>{
    const {original,discover,owner,share,review,decide,desk} = await setup();
    const shared = await share(original,'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    const before = await owner({action:'get',campaign});
    expect(revision).not.toBe(before.revision);
    const id = finds.find(c=>c.title===payroll.title)!.id;
    const other = await discover('Private campaign');
    const siblingId = other.cases.find(c=>c.title===payroll.title)!.id;
    expect(()=>desk.deskDecide(reviewer,{campaign,revision,id:siblingId,decision:'keep'})).toThrow();
    const blocked = await owner({action:'choose',...version(other),decision:{kind:'block',id:siblingId}});
    const current = review(campaign);
    expect(current.revision).not.toBe(revision);
    expect((await owner({action:'get',campaign})).revision).toBe(before.revision);
    expect(current.finds.map(c=>c.url)).toEqual([article.url]);
    expect(JSON.stringify(current)).not.toContain('Private campaign');
    expect(()=>desk.deskDecide(reviewer,{campaign,revision,id,decision:'audience'})).toThrow(expect.objectContaining({code:'conflict'}));
    expect((await owner({action:'get',campaign})).cases).toEqual(before.cases);

    // The staff member saw only the article. A sibling's unblock must not add
    // a second find to that Keep before the staff member sees the new group.
    const articleId = current.finds[0]!.id;
    expect(current.finds[0]!.group).toEqual([articleId]);
    await owner({action:'choose',...version(blocked),decision:{kind:'unblock',value:'news.ycombinator.com'}});
    const refreshed = review(campaign);
    expect(refreshed.revision).not.toBe(current.revision);
    expect((await owner({action:'get',campaign})).revision).toBe(before.revision);
    const group = refreshed.finds.find(c=>c.id===articleId)!.group;
    expect(group).toHaveLength(2);
    const keep = {campaign,revision:current.revision,id:articleId,decision:'keep'};
    expect(()=>desk.deskDecide(reviewer,keep)).toThrow(expect.objectContaining({code:'conflict'}));
    decide({...keep,revision:refreshed.revision});
    const v = await owner({action:'get',campaign});
    expect(v.daily?.work.map(w=>w.cases.slice().sort())).toEqual([group.slice().sort()]);
  });

  it('invalidates Keep when the age limit removes a group member without an owner edit',async()=>{
    const {owner,original,share,review,desk,access} = await setup();
    const saved = await owner({action:'save',...version(original),profile:{...profile,criteria:{createdDays:1}}});
    const shared = await share(saved,'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    const pair = finds.find(c=>c.url===article.url)!;
    expect(pair.group).toHaveLength(2);
    access.now+=18*hour;
    // The article is still eligible. Only the older question expired.
    const keep = {campaign,revision,id:pair.id,decision:'keep'};
    expect(()=>desk.deskDecide(reviewer,keep)).toThrow(expect.objectContaining({code:'conflict'}));
    const fresh = review(campaign);
    expect(fresh.revision).not.toBe(revision);
    expect(fresh.finds.find(c=>c.id===pair.id)?.group).toEqual([pair.id]);
    expect(await owner({action:'get',campaign})).toMatchObject({revision:shared.revision,daily:{work:[]}});
  });

  it('loses access when Setup is saved again and cannot reuse an old decision after the owner shares again',async()=>{
    const {owner,original,share,review,decide,desk} = await setup();
    const shared = await share(original,'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    const before = {campaign,revision,id:finds[0]!.id,decision:'keep'};
    const saved = await owner({action:'save',...version(shared),profile:{...profile,campaignName:'Updated pilot'}});
    expect(saved.sharing?.grants).toEqual([]);
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[]});
    denial(()=>desk.deskReview(reviewer,campaign));
    denial(()=>desk.deskDecide(reviewer,before));
    await share(saved,'decide');
    const current = review(campaign);
    expect(current.finds).toEqual(finds);
    expect(()=>desk.deskDecide(reviewer,before)).toThrow(expect.objectContaining({code:'conflict'}));
    decide({...before,revision:current.revision});
  });

  it('checks current read permission, pack binding and contract eligibility on reads and decisions',async()=>{
    const {original,access,share,review,desk} = await setup();
    const shared = await share(original,'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    const unavailable = () => {
      denial(()=>desk.deskReview(reviewer,campaign));
      denial(()=>desk.deskDecide(reviewer,{campaign,revision,id:finds[0]!.id,decision:'expertise'}));
    };
    access.reads=false;
    unavailable();
    access.reads=true;
    access.supportsDesk=false;
    unavailable();
    access.supportsDesk=true;
    access.binding=start+1;
    unavailable();
    access.binding=undefined;
    unavailable();
    access.binding=start;
    access.contracts=access.contracts.filter(c=>c.id!==reviewer);
    unavailable();
    expect((await share(shared,'remove')).sharing?.grants).toEqual([]);
  });

  it('hides a paused campaign and requires a fresh decision when its owner resumes it',async()=>{
    const {owner,original,share,review,decide,desk} = await setup();
    const shared = await share(original,'decide');
    const active = await owner({action:'start',...version(shared)});
    const {campaign,revision,finds} = review(active.campaign!);
    const request = {campaign,revision,id:finds[0]!.id,decision:'answered'};
    const paused = await owner({action:'pause',...version(active)});
    expect(paused.sharing?.enabled).toBe(false);
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[]});
    denial(()=>desk.deskReview(reviewer,campaign));
    denial(()=>desk.deskDecide(reviewer,request));
    await owner({action:'resume',...version(paused)});
    const fresh = review(campaign);
    expect(()=>desk.deskDecide(reviewer,request)).toThrow(expect.objectContaining({code:'conflict'}));
    decide({...request,revision:fresh.revision});
  });

  it('revokes access during discovery without a late result restoring it',async()=>{
    const {owner,original,share,review,desk,fetch} = await setup();
    const shared = await share(original,'decide');
    const {campaign,revision,finds} = review(shared.campaign!);
    let finish!:(response:unknown)=>void;
    fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending = owner({action:'run',...version(shared),check:'discover'});
    const running = await owner({action:'get',campaign});
    expect(running.running).toBe(true);
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[]});
    denial(()=>desk.deskReview(reviewer,campaign));
    denial(()=>desk.deskDecide(reviewer,{campaign,revision,id:finds[0]!.id,decision:'keep'}));
    const revoked = await share(running,'remove');
    finish({hits:[{...payroll,objectID:'99'}]});
    await expect(pending).rejects.toMatchObject({code:'conflict'});
    expect(desk.deskReview(reviewer,'list')).toEqual({campaigns:[]});
    denial(()=>desk.deskReview(reviewer,campaign));
    denial(()=>desk.deskDecide(reviewer,{campaign,revision,id:finds[0]!.id,decision:'keep'}));
    expect(await owner({action:'get',campaign})).toEqual(revoked);
  });
});
