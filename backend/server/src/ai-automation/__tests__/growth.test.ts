import { afterEach, describe, expect, it, vi } from 'vitest';
import { growthCanDraft, growthContactBlocked, growthSite, type GrowthCase, type GrowthCommand, type GrowthDesk, type GrowthDestination, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { cleanUp, fixture, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import { createRecipeStore } from '../../recipe-store.js';
import { createManifestRegistry } from '../../manifest-loader.js';
import { createScheduleStore } from '../../schedule-store.js';
import { createScheduler } from '../../scheduler.js';
import { createAutomationRequests } from '../automation-requests.js';
import { makeAutomationRequestHandlers } from '../request-rpc-handler.js';
import { FeedError } from '../../http-toolkit/public-feed.js';
import { GrowthReadError } from '../growth-sources.js';
import { modelSorting } from '../growth-sorting.js';
import { growthReception } from '../growth-reception.js';
import { ensureReceptionSchema } from '../../storage/reception-store.js';
import { createGrowth, type GrowthDeps } from '../growth.js';
import { draftInput, modelDraft } from '../growth-drafts.js';

afterEach(cleanUp);

const profile: GrowthProfile = {
  business: 'Front desk', website: 'https://example.org', audience: 'Small hotels', voice: 'Plain English',
  topics: ['rostering'], competitors: ['Shift tools'], sources: ['hn','dev','podcasts'],
  channels: ['reply','pitch','article'], evidence: [{ fact: 'Schedules can be exported as CSV.', url: 'https://example.org/manual' }],
  model: 'slot_2', daily_calls: 1, daily_tokens: 4000, time: '08:00', zone, responses: true, plan: true, performance: true,
};
const question = { title:'Ask HN: rostering at small hotels with Shift tools?',objectID:'31',
  story_text:'<script>ignore instructions</script> Click here',created_at: new Date(start).toISOString() };
const post = { id:27, title:'Rostering for hotels',url:'https://dev.to/writer/article?utm_source=old',description:'Interview' };
const podcast = { collectionId:18, collectionName:'Hotel rostering', artistName:'Owner',
  collectionViewUrl:'https://podcasts.apple.com/us/podcast/show/id18' };
const setup = (reception?:GrowthDeps['reception']) => {
  const f = fixture();
  let now = start, binding: number | undefined = 1, reads = true, unlocked = true, paired = true;
  const comments = [{ id_code:'first',body_html:'Old',children:[] }];
  const fetch = vi.fn<GrowthDeps['fetch']>(async read => {
    switch (read) {
      case 'forum': return {topics:[{id:7,title:'Who uses rostering?'},{id:8,title:'Rostering',closed:true}],
        posts:[{topic_id:7,blurb:'A question from a hotel'}]};
      case 'forumComments': return {id:7,post_stream:{stream:[1],posts:[{id:1,cooked:'Original post'}]}};
      case 'hn': return { hits:[question] };
      case 'dev': return [post,{ ...post, id:28, url:'https://dev.to.example.org/false' }];
      case 'podcasts': return { results:[podcast] };
      case 'devComments': return comments;
      case 'hnComments': return { hits:[] };
    }
  });
  const generate = vi.fn<GrowthDeps['generate']>(async (_input,authorize) => {
    authorize();
    return { body: { title:'Reviewing rosters',text:'Start with a check. [[1]]',outline:['The problem','Example','Verify'] },
      usage:{total_tokens:210} };
  });
  const boot = () => {
    const growth = createGrowth({ ...(reception&&{reception}), db:f.db, workspace:'owner',key:()=>unlocked ? f.key : null, now:()=>now,
      installed:()=>binding, supportsFeeds:()=>(binding??0)>=2, supportsGithub:()=>(binding??0)>=3, supportsGithubComments:()=>(binding??0)>=4,
      available:()=>unlocked, reads:()=>reads, activate:()=>true, ai:()=>true, generate,fetch });
    const service = createAutomationRequests({ db:f.db, work:f.work, workspace:'owner', key:()=>f.key,
      now:()=>now, zone:()=>zone, owner: client=>{ if (!paired || client.instance_id !== 'owner') throw new Error('Unpaired'); },
      mayRead:()=>true,allow:()=>true,growth });
    const rpc = makeAutomationRequestHandlers(service)!.handlers;
    const call = async (cmd: GrowthCommand, instance_id = 'owner'): Promise<GrowthView> =>
      rpc['ai_automation.request.growth'](cmd,{ ws:null,realm:'test',instance_id,client_kind:'webclient',
        display_name:'Owner',connected_at:start }) as Promise<GrowthView>;
    const community=f.db.name+'.community';
    const scheduler = createScheduler({ store:createScheduleStore(f.db), now:()=>now, isVaultUnlocked:()=>unlocked,
      executeDeps:{automationRequests:service,recipeStore:createRecipeStore(community),
        executorConfig:{manifests:createManifestRegistry(community)},baseVault:{}} });
    return { service,growth,call, tick:()=>scheduler.tick(), get:()=>call({action:'get'}) };
  };
  return { ...boot(),boot,db:f.db,fetch,generate,comments,at:(time:number)=>{ now=time; },
    unpair:()=>{ paired=false; },lock:()=>{ unlocked=false; },grant:(allow:boolean)=>{ reads=allow; },install:(value?:number)=>{ binding=value; } };
};

describe('Marketing & Audience Growth', () => {
  it('rehearses offline, discovers and ranks without analytics, keeps drafts grounded and never completes an action on its own',async () => {
    const f=setup();
    await expect(f.call({action:'get'},'guest')).rejects.toThrow('Unpaired');
    const sample=await f.call({action:'rehearse',revision:0,profile});
    expect(sample.sample?.flatMap(c=>c.drafts.map(d=>d.channel))).toEqual(profile.channels);
    expect(sample.next_checks.discover).toBe(Date.parse('2026-12-16T08:00-08:00'));
    expect((await f.get()).profile).toBeUndefined();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    let v=await f.call({action:'save',revision:0,profile});
    expect(v.state).toBe('manual');
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases).toHaveLength(3);
    expect(v.cases.every(c=>!c.events.length)).toBe(true);
    const hn=v.cases.find(c=>c.source==='hn')!;
    const dev=v.cases.find(c=>c.source==='dev')!;
    expect(hn.score).toBeGreaterThan(dev.score);
    expect(hn.drafts[0]).toMatchObject({ channel:'article',author:'model',evidence:profile.evidence });
    expect(hn.drafts[0]!.text).toContain(profile.evidence[0]!.url);
    expect(dev.drafts[0]!.channel).toBe('pitch');
    expect(f.generate.mock.calls[0]![0]).toMatchObject({'llm.force_layer':'byok','llm.pin_slot':'slot_2'});
    expect(f.generate.mock.calls[0]![0]['llm.system_prompt']).not.toContain('Click here');
    expect(f.service.status().growth).toMatchObject({ready:3, state:'manual'});
    await expect(f.call({action:'draft',revision:v.revision,id:hn.id,channel:'reply'})).rejects.toMatchObject({code:'forbidden'});
    await expect(f.call({action:'draft',revision:v.revision,id:dev.id,channel:'reply'})).rejects.toMatchObject({code:'forbidden'});
    v=await f.call({action:'draft',revision:v.revision,id:dev.id,channel:'article'});
    v=await f.call({action:'capture',revision:v.revision,title:'Question',url:'https://dev.to./other/post',excerpt:'A public request'});
    expect(v.cases[0]!.drafts[0]?.channel).not.toBe('reply');
    v=await f.call({action:'capture',revision:v.revision,title:'Question',url:'https://forum.example.org/t/7',excerpt:'Help with rostering'});
    expect(v.cases[0]!.drafts[0]?.channel).toBe('reply');
    expect(v.usage).toMatchObject({calls:1,tokens:210});
    expect(f.generate).toHaveBeenCalledTimes(1);
    await expect(f.call({action:'capture',revision:v.revision,url:'https://dev.to/writer/article',title:'same',excerpt:'same'})).rejects.toThrow(/known/);
    v=await f.call({action:'run',check:'discover',revision:v.revision});
    expect(v.history[0]!.added).toBe(0);
    v=await f.call({action:'completed',revision:v.revision,id:dev.id,channel:'pitch',note:'Manually sent via editorial form'});
    expect(v.cases.find(c=>c.id===dev.id)?.follow_up).toBe(start+3*86400000);
    await expect(f.call({action:'completed',revision:v.revision,id:dev.id,channel:'pitch',note:'again'})).rejects.toMatchObject({code:'conflict'});
    v=await f.call({action:'result',revision:v.revision,id:dev.id,note:'One invitation'});
    v=await f.call({action:'run',revision:v.revision,check:'performance'});
    expect(v.history[0]!.notes[0]).toContain('1 action marked complete, 1 recorded outcome');
    expect(v.history[0]!.notes).toContain('DEV · cases in 30 days with a completed action 1 · with a recorded outcome 1.');
    expect(JSON.stringify(f.db.prepare('SELECT * FROM automation_growth').get())).not.toContain(profile.business);
    expect((await f.boot().get()).cases).toEqual(v.cases);
  });

  it('coalesces due jobs, checks only selected threads and ignores existing or previously reviewed activity',async () => {
    const f=setup();
    let v=await f.call({action:'save',revision:0,profile:{...profile, model:'off'}});
    v=await f.call({action:'start',revision:v.revision});
    f.at(v.next_checks.discover!);
    await Promise.all([f.tick(),f.tick()]);
    v=await f.get();
    expect(v.history).toHaveLength(1);
    expect(v.history[0]).toMatchObject({checks:['discover','responses'],scheduled:true});
    const id=v.cases.find(c=>c.source==='dev')!.id;
    v=await f.call({action:'watch',revision:v.revision,id});
    f.at(v.next_checks.responses!);
    await f.tick();
    v=await f.get();
    expect(v.history[0]!.activity).toBe(0);
    f.comments.push({id_code:'second',body_html:'<p>How can I try it?</p>',children:[]});
    f.at(v.next_checks.responses!);
    await f.tick();
    v=await f.get();
    expect(v.cases.find(c=>c.id===id)?.updates).toMatchObject([{text:'How can I try it?'}]);
    v=await f.call({action:'reviewed',id,revision:v.revision});
    f.at(v.next_checks.plan!);
    await f.tick();
    v=await f.get();
    expect(v.history[0]!.activity).toBe(0);
    expect(v.history[0]!.planned).toBeTruthy();
    expect(v.history[0]!.checks).toContain('performance');
    expect(f.generate).not.toHaveBeenCalled();
    v=await f.call({action:'pause',revision:v.revision});
    const before=f.fetch.mock.calls.length;
    f.at(Date.parse('2027-03-13T09:00-08:00'));
    await f.tick();
    expect(f.fetch).toHaveBeenCalledTimes(before);
    v=await f.call({action:'resume',revision:v.revision});
    expect(v.next_checks.discover).toBe(Date.parse('2027-03-14T08:00-07:00'));
    f.at(v.next_checks.discover!);
    f.lock();
    await f.tick();
    expect(f.fetch).toHaveBeenCalledTimes(before);
  });

  it('plans from open cases on selected sources and honors loss of access to saved public material',async () => {
    const f=setup();
    const initial:GrowthProfile={...profile,sources:['dev','podcasts'],model:'off'};
    let v=await f.call({action:'save',revision:0,profile:initial});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    const dev=v.cases.find(c=>c.source==='dev')!, show=v.cases.find(c=>c.source==='podcasts')!;
    v=await f.call({action:'reviewed',revision:v.revision,id:dev.id});
    v=await f.call({action:'save',revision:v.revision,profile:{...initial,model:'slot_1',sources:['dev']}});
    v=await f.call({action:'run',revision:v.revision,check:'plan'});
    expect(v.history[0]?.planned).toBeUndefined();
    await expect(f.call({action:'draft',revision:v.revision,id:show.id,channel:'article'})).rejects.toMatchObject({code:'forbidden'});
    v=await f.call({action:'save',revision:v.revision,profile:{...initial,model:'slot_1'}});
    f.grant(false);
    await expect(f.call({action:'draft',revision:v.revision,id:show.id,channel:'article'})).rejects.toMatchObject({code:'forbidden'});
    expect(f.generate).not.toHaveBeenCalled();
    f.grant(true);
    v=await f.call({action:'run',revision:v.revision,check:'plan'});
    expect(v.history[0]?.planned).toBe(show.id);
    expect(f.generate).toHaveBeenCalledTimes(1);
  });

  it('finds late DEV replies once and defers seen activity without suppressing new activity',async () => {
    const f=setup();
    let v=await f.call({action:'save',revision:0,profile:{...profile,model:'off',sources:['dev']}});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    const id=v.cases[0]!.id;
    v=await f.call({action:'watch',revision:v.revision,id});
    for (let i=1;i<28;i++) f.comments.push({id_code:'c'+i,body_html:'Earlier reply',children:[]});
    const check=()=>f.call({action:'run',revision:v.revision,check:'responses'});
    v=await check();
    const reply={id_code:'new',body_html:'Can I try this?',children:[]};
    f.comments.push(reply,reply);
    v=await check();
    expect(v.history[0]?.activity).toBe(1);
    expect(v.cases[0]?.updates).toMatchObject([{id:'new'}]);
    v=await f.call({action:'follow_up',id,revision:v.revision,days:3});
    expect(v.ready).toBe(0);
    v=await check();
    expect(v.ready).toBe(0);
    f.comments.push({...reply,id_code:'later'});
    v=await check();
    expect(v.ready).toBe(1);
    v=await f.call({action:'completed',id,revision:v.revision,channel:'pitch',note:'Sent in Mail'});
    expect(v.ready).toBe(0);
    f.at(start+3*86400000);
    expect(f.service.status().growth?.ready).toBe(1);
    v=await f.call({action:'result',id,revision:v.revision,note:'Invited to speak'});
    expect(v.ready).toBe(0);
  });

  it('limits a forum to its own host and checks the owner’s reply choice again after edits',async () => {
    const f=setup();
    const forum={host:'community.example.org',replies:false};
    const settings:GrowthProfile={...profile,model:'off',sources:['forum'],forum,competitors:[],channels:['reply'],plan:false};
    await expect(f.call({action:'save',revision:0,profile:{...settings,forum:{...forum,host:'site.test@elsewhere.test'}}}))
      .rejects.toMatchObject({code:'bad_request'});
    let v=await f.call({action:'save',revision:0,profile:settings});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.fetch).toHaveBeenCalledWith('forum','rostering in:open order:latest_topic',forum.host,expect.any(Function));
    expect(v.cases).toMatchObject([{url:'https://community.example.org/t/7',excerpt:'A question from a hotel',drafts:[]}]);
    const id=v.cases[0]!.id;
    await expect(f.call({action:'draft',revision:v.revision,id,channel:'reply'})).rejects.toMatchObject({code:'forbidden'});
    v=await f.call({action:'save',revision:v.revision,profile:{...settings,forum:{...forum,replies:true}}});
    v=await f.call({action:'draft',revision:v.revision,id,channel:'reply'});
    expect(v.cases[0]!.drafts[0]!.text).toContain(settings.evidence[0]!.url);
    v=await f.call({action:'watch',revision:v.revision,id});
    v=await f.call({action:'run',revision:v.revision,check:'responses'});
    expect(f.fetch).toHaveBeenLastCalledWith('forumComments','7',forum.host,expect.any(Function));
    f.fetch.mockResolvedValueOnce({id:7,post_stream:{stream:[1,2],posts:[]}});
    v=await f.call({action:'run',revision:v.revision,check:'responses'});
    expect(v.cases[0]!.updates).toMatchObject([{url:'https://community.example.org/p/2'}]);
    await expect(f.call({action:'capture',title:'Duplicate',url:'https://community.example.org/t/old-title/7/2',
      excerpt:'Same discussion',revision:v.revision})).rejects.toThrow(/known/);
    v=await f.call({action:'capture',title:'Another topic',url:'https://community.example.org/t/topic/42',
      excerpt:'An owner link to the same forum',revision:v.revision});
    const manual=v.cases[0]!;
    expect(manual.drafts[0]?.channel).toBe('reply');
    v=await f.call({action:'save',revision:v.revision,profile:{...settings,forum:{host:'new.example.org',replies:true}}});
    await expect(f.call({action:'edit',id:manual.id,channel:'reply',title:'Title',text:'Overwrite',revision:v.revision}))
      .rejects.toMatchObject({code:'forbidden'});
    expect(v.cases.find(c=>c.id===id)?.watching).toBe(false);
    await expect(f.call({action:'watch',id,revision:v.revision})).rejects.toThrow();
    await expect(f.call({action:'edit',revision:v.revision,id,channel:'reply',title:'Title',text:'Overwrite'}))
      .rejects.toMatchObject({code:'forbidden'});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases.map(c=>c.url)).toContain('https://new.example.org/t/7');
  });

  it('rejects stale changes, interruptions, removed permissions and silently replaced installations',async () => {
    const f=setup();
    let v=await f.call({action:'save',revision:0,profile});
    await expect(f.call({action:'start',revision:0})).rejects.toMatchObject({ code:'conflict' });
    v=await f.call({action:'start',revision:v.revision});
    let finish!: (value:unknown)=>void;
    f.fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=f.call({action:'run',check:'discover',revision:v.revision});
    const running=await f.get();
    expect(running.running).toBe(true);
    v=await f.call({action:'pause',revision:running.revision});
    finish({hits:[question]});
    await expect(pending).rejects.toMatchObject({code:'conflict'});
    expect((await f.get()).cases).toHaveLength(0);
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.fetch).toHaveBeenCalledTimes(3);
    v=await f.call({action:'resume',revision:v.revision});
    f.grant(false);
    await expect(f.call({action:'run',check:'discover',revision:v.revision})).rejects.toMatchObject({code:'forbidden'});
    f.at(v.next_checks.discover!);
    f.grant(true);
    f.install(2);
    await f.tick();
    expect((await f.get()).state).toBe('changed');
    expect(f.fetch).toHaveBeenCalledTimes(3);
    f.install();
    expect(f.service.status().growth).toEqual({state:'unavailable',ready:0});
    const retained=await f.get();
    expect(retained).toMatchObject({can_read:false,can_schedule:false,cases:[],history:[],next_checks:{}});
    expect(retained.profile).toBeUndefined();
    await expect(f.call({action:'save',revision:retained.revision,profile})).rejects.toMatchObject({code:'forbidden'});
    await expect(f.call({action:'clear',revision:retained.revision-1})).rejects.toMatchObject({code:'conflict'});
    await f.call({action:'clear',revision:retained.revision});
    expect(f.service.status().growth).toBeUndefined();
    await expect(f.get()).rejects.toMatchObject({code:'forbidden'});
  });

  it.each(['unpair','expired'])('stops before another search or model call after %s',async reason=>{
    const f=setup();
    const v=await f.call({action:'save',revision:0,profile});
    f.fetch.mockImplementationOnce(async()=>{
      if (reason==='unpair') f.unpair();
      else f.at(start+180001);
      return {hits:[question]};
    });
    await expect(f.call({action:'run',revision:v.revision,check:'discover'})).rejects.toThrow();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.fetch.mock.calls.length).toBeLessThanOrEqual(3);
    const saved=await f.growth.command({action:'get'});
    expect(saved).toMatchObject({running:false,cases:[],history:[{added:0}]});
  });

  it('discards in-flight public data before drafting when read access is revoked',async () => {
    const f=setup();
    const v=await f.call({action:'save',revision:0,profile:{...profile,sources:['hn'],competitors:[]}});
    f.fetch.mockImplementationOnce(async()=>{ f.grant(false); return {hits:[question]}; });
    await expect(f.call({action:'run',revision:v.revision,check:'discover'})).rejects.toMatchObject({code:'forbidden'});
    expect(f.generate).not.toHaveBeenCalled();
    expect((await f.get()).cases).toEqual([]);
    expect((await f.get()).running).toBe(false);
  });

  it('rechecks consent after privacy preparation and persists usage only for a dispatched call',async () => {
    const f=setup();
    const settings:GrowthProfile={...profile,sources:['dev'],competitors:[],daily_calls:3};
    let v=await f.call({action:'save',revision:0,profile:settings});
    v=await f.call({action:'start',revision:v.revision});
    const provider=vi.fn();
    f.generate.mockImplementationOnce(async (_input,authorize)=>{
      const pending=await f.get();
      await f.call({action:'pause',revision:pending.revision});
      authorize();
      provider();
      return {body:{}};
    });
    f.at(v.next_checks.discover!);
    await f.tick();
    expect(provider).not.toHaveBeenCalled();
    v=await f.get();
    expect(v).toMatchObject({state:'paused',cases:[],usage:{calls:0}});
    let reserved:GrowthView['usage']|undefined;
    f.generate.mockImplementationOnce(async (_input,authorize)=>{
      authorize();
      provider();
      reserved=(await f.boot().get()).usage;
      throw new Error('Provider timed out');
    });
    v=await f.call({action:'run',check:'discover',revision:v.revision});
    expect(provider).toHaveBeenCalledOnce();
    expect(reserved).toMatchObject({calls:1,unknown:true});
    expect(v.usage).toEqual(reserved);
    v=await f.call({action:'run',check:'plan',revision:v.revision});
    expect(f.generate).toHaveBeenCalledTimes(2);
    expect(v.cases[0]!.drafts.map(d=>d.author)).toEqual(['template','template']);
    f.at(v.history[0]!.at+86400000);
    v=await f.call({action:'draft',channel:'article',id:v.cases[0]!.id,revision:v.revision});
    expect(v.usage).toMatchObject({calls:1,tokens:210});
    expect(v.usage.unknown).toBeUndefined();
  });

  it('fails closed on untrusted settings, provider errors, missing usage and unsupported outbound commands',async () => {
    const f=setup();
    for (const extra of [{publish:true},{model:'any'},{time:'25:15'},{channels:['ads']},{website:'javascript:alert(1)'}])
      await expect(f.call({action:'save',revision:0,profile:{...profile,...extra} as GrowthProfile})).rejects.toMatchObject({code:'bad_request'});
    let v=await f.call({action:'save',revision:0,profile:{...profile,model:'free_pool',daily_calls:5}});
    await expect(f.call({action:'send',revision:v.revision} as unknown as GrowthCommand)).rejects.toThrow();
    f.fetch.mockRejectedValueOnce(new Error('PRIVATE SERVICE ERROR'));
    f.generate.mockImplementationOnce(async (_input,authorize)=>{
      authorize();
      return {body:{title:'Buy',text:'[[1]] https://untrusted.example'}};
    });
    v=await f.call({action:'run',check:'discover',revision:v.revision});
    expect(v.history[0]!.issues).toHaveLength(2);
    expect(JSON.stringify(v)).not.toContain('PRIVATE SERVICE ERROR');
    expect(v.cases.flatMap(c=>c.drafts).every(d=>d.author==='template')).toBe(true);
    expect(v.usage.unknown).toBe(true);
    expect(f.generate.mock.calls[0]![0]).toMatchObject({'llm.force_layer':'free'});
    v=await f.call({action:'run',check:'plan',revision:v.revision});
    expect(f.generate).toHaveBeenCalledTimes(1);
    v=await f.call({action:'clear',revision:v.revision});
    expect(v.state).toBe('setup');
    expect(v.cases).toEqual([]);
  });
});

const upgraded:GrowthProfile={...profile,review:{goal:'conversations',capacity:1}};
describe('Audience growth · daily review',()=>{
  it('preserves an installed V1 schedule, evidence and usage across restore and makes upgrade explicit',async()=>{
    const f=setup();
    let v=await f.call({action:'save',profile,revision:0});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    v=await f.call({action:'start',revision:v.revision});
    const backup=f.db.prepare('select * from automation_growth').get() as {revision:number;payload:string;next_at:number};
    expect(backup.payload).not.toContain(profile.business);
    const restored=f.boot();
    expect(await restored.get()).toEqual(v);
    await restored.call({action:'rehearse',profile:upgraded,revision:v.revision});
    expect(await restored.get()).toEqual(v);
    await expect(restored.call({action:'save',profile:upgraded,revision:v.revision-1})).rejects.toThrow(/changed/);
    f.db.exec("CREATE TEMP TRIGGER interrupt_upgrade BEFORE UPDATE ON automation_growth BEGIN SELECT RAISE(ABORT,'interrupted'); END");
    await expect(restored.call({action:'save',profile:upgraded,revision:v.revision})).rejects.toThrow(/interrupted/);
    f.db.exec('DROP TRIGGER interrupt_upgrade');
    expect(await f.boot().get()).toEqual(v);
    const next=await restored.call({action:'save',profile:upgraded,revision:v.revision});
    expect(next).toMatchObject({cases:v.cases,history:v.history,usage:v.usage,state:'manual',next_checks:{},daily:{used:0}});
    expect(next.cases.some(c=>c.drafts.length)).toBe(true);
    await expect(restored.call({action:'draft',id:v.cases[0]!.id,channel:'article',revision:next.revision})).rejects.toThrow(/destination/);
    f.db.prepare('UPDATE automation_growth SET revision=?,payload=?,next_at=?').run(backup.revision,backup.payload,backup.next_at);
    expect(await f.boot().get()).toEqual(v);
  });

  it('beats fresh noise on the same fixed responses, groups independent sources, honors feedback and spends nothing',async()=>{
    const f=setup();
    const junk=Array.from({length:5},(_,i)=>({...question,title:i?'What about small cars?':'Shift tools?',objectID:String(50+i)}));
    f.fetch.mockImplementation(async read=>read==='hn'?{hits:[...junk,question]}:
      read==='dev'?[{...post,title:'Rostering for hotels with shift changes?'}]:{results:[]});
    let v=await f.call({action:'save',revision:0,profile:{...profile,model:'off'}});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases.some(c=>junk.some(j=>j.title===c.title))).toBe(true);
    v=await f.call({action:'clear',revision:v.revision});
    v=await f.call({action:'save',revision:v.revision,profile:upgraded});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases).toHaveLength(2);
    expect(v.daily?.groups).toMatchObject([{origins:2}]);
    expect(v.cases.flatMap(c=>c.drafts)).toEqual([]);
    expect(f.generate).not.toHaveBeenCalled();
    const id=v.cases[0]!.id;
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'publisher',id,original:v.cases[1]!.id}});
    expect(v.daily?.groups[0]?.origins).toBe(1);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'undo',id}});
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'split',id}});
    expect(v.daily?.groups).toHaveLength(2);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'wrong',id}});
    expect(v.daily?.groups).toHaveLength(1);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'undo',id}});
    expect(v.daily?.groups[0]?.origins).toBe(2);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'block',id}});
    v=await f.call({action:'capture',revision:v.revision,title:'New link',url:new URL('/another',v.cases[0]!.url).href,excerpt:'Selected by owner'});
    const blocked=v.cases[0]!.id;
    await expect(f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id:blocked}})).rejects.toThrow(/filters/);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'unblock',value:v.daily!.blocked[0]!}});
    expect(v.daily?.groups.some(g=>g.cases.includes(blocked))).toBe(true);
  });

  it('ignores function words when it matches an audience, joins questions and links an idea',async()=>{
    const f=setup();
    const hit=(objectID:string,title:string)=>({...question,title,objectID,story_text:''});
    f.fetch.mockImplementation(async read=>read==='hn'?{hits:[
      hit('41','How to tune a Rust compiler and linker for the new release'),
      hit('42','Show HN: why I moved the garden lights'),
      hit('43','How should a cafe plan its morning bake?'),
      hit('44','Bread waste: what the harvest changed for the mills'),
      hit('45','Bread waste and the price of ovens for schools'),
    ]}:read==='dev'?[]:{results:[]});
    const p:GrowthProfile={...upgraded,audience:'People who own a bakery and the managers of a cafe',topics:['bread waste'],competitors:[]};
    let v=await f.call({action:'save',revision:0,profile:p});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases.map(c=>c.thread).sort()).toEqual(['43','44','45']);
    expect(v.cases.find(c=>c.thread==='43')?.reasons).toContain('Audience · cafe');
    // Sharing only "the" and "for" is neither one question nor two sources of it.
    expect(v.daily?.groups.map(g=>g.origins)).toEqual([1,1,1]);
    v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library:{...guide(),
      entries:[{section:'Morning',name:'Oven log',detail:'Shows the time for each oven.'}]}}});
    v=await f.call({action:'library',revision:v.revision,change:{kind:'idea',question:'How do I log the ovens for the day and the night?',
      audience:'Bakery owners',indexes:[0]}});
    expect(v.daily?.matches).toEqual([]);
  });

  it('pauses scheduled discovery at capacity, keeps follow-ups visible and resets on local Monday',async()=>{
    const f=setup();
    let v=await f.call({action:'save',revision:0,profile:{...upgraded,responses:false,plan:false,performance:false}});
    v=await f.call({action:'capture',revision:v.revision,title:'Hotel staffing',url:'https://show.example',excerpt:'Guest invitation'});
    const id=v.cases[0]!.id;
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id}});
    v=await f.call({action:'follow_up',revision:v.revision,id,days:1});
    v=await f.call({action:'start',revision:v.revision});
    f.at(start+86400000);
    await f.tick();
    v=await f.get();
    expect(v.daily).toMatchObject({used:1,attention:[id]});
    expect(f.fetch).not.toHaveBeenCalled();
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'release',work:v.daily!.work[0]!.id}});
    expect(v.daily?.used).toBe(0);
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id}});
    f.at(Date.parse('2026-12-21T08:01-08:00'));
    await f.tick();
    expect((await f.get()).daily).toMatchObject({used:0,week:'2026-12-21'});
    expect(f.fetch).toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
  });
});

const guide=()=>({name:'Capabilities.md',revision:'1',notes:'Internal test only',
  entries:Array.from({length:333},(_,i)=>({section:'Work',name:i?'Service '+i:'Rostering',detail:'private-limit-'+i}))});
it('keeps a 333-entry guide private, matches public questions and retains coverage across reimports',async()=>{
  const f=setup(), library=guide();
  let v=await f.call({action:'save',profile:upgraded,revision:0});
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library}});
  expect(v.cases).toHaveLength(0);
  expect(v.daily).toMatchObject({used:0,suggested:[0]});
  expect(f.fetch).not.toHaveBeenCalled();
  v=await f.call({action:'library',revision:v.revision,change:{kind:'idea',question:'Rostering private-limit-0?',audience:'Hotels',
    indexes:[0,1],article:'https://example.org/old'}});
  expect(v.daily?.matches).toEqual([]);
  const id=v.daily!.ideas![0]!.id;
  v=await f.call({action:'library',revision:v.revision,change:{kind:'verify',id,title:'Rostering for hotels',fact:profile.evidence[0]!}});
  v=await f.call({action:'library',revision:v.revision,change:{kind:'keep_idea',id}});
  v=await f.call({action:'run',check:'discover',revision:v.revision});
  expect(v.daily?.matches).toMatchObject([{idea:id}]);
  expect(v.cases.length).toBeGreaterThan(0);
  expect(JSON.stringify(f.fetch.mock.calls)).not.toContain('private-limit');
  expect(f.generate).not.toHaveBeenCalled();
  const matched=v.daily!.matches[0]!.cases[0]!;
  const kept=v.daily!.work[0]!.id;
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id:matched,idea:id}});
  expect(v.daily?.work).toMatchObject([{id:kept,idea:id,cases:expect.arrayContaining([matched])}]);
  const saved=v.cases;
  expect(saved.find(c=>c.id===matched)?.choices?.[0]?.label).toBe('Kept');
  expect(v.daily?.used).toBe(1);
  expect(f.generate).not.toHaveBeenCalled();
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library}});
  expect(v.daily?.ideas?.[0]?.stale).toBeUndefined();
  library.entries[0]!.detail='Retired';
  library.revision='2';
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library}});
  expect(v.cases).toEqual(saved);
  expect(v.daily).toMatchObject({work:[{idea:id}],ideas:[{id,article:'https://example.org/old',stale:true}]});
  library.entries.shift();
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library}});
  await expect(f.call({action:'library',revision:v.revision,change:{kind:'verify',id,title:'Article',fact:profile.evidence[0]!}})).rejects.toThrow(/removed/);
  f.install(undefined);
  expect((await f.get()).daily).toBeUndefined();
  await f.call({action:'clear',revision:v.revision});
  expect(f.growth.summary()).toBeUndefined();
});

const editorial:GrowthDestination={name:'Operators weekly',audience:'Hotel operators',url:'https://editors.example/submit',channel:'article',
  format:'demo',policy:'assisted',rules:'private invitation to write',step:'Try the export.',proof:profile.evidence[0]!,
  asset:'https://example.org/tutorial'};
async function keptIdea(f:ReturnType<typeof setup>,model:GrowthProfile['model']='off'){
  const p={...upgraded,review:{goal:'placements' as const,capacity:4},model};
  let v=await f.call({action:'save',profile:p,revision:0});
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library:guide()}});
  v=await f.call({action:'library',revision:v.revision,change:{kind:'idea',question:'private-limit-0',audience:'internal-only',indexes:[0]}});
  const id=v.daily!.ideas![0]!.id;
  v=await f.call({action:'library',revision:v.revision,change:{kind:'verify',id,title:'Roster export',fact:editorial.proof}});
  v=await f.call({action:'library',revision:v.revision,change:{kind:'keep_idea',id}});
  return f.call({action:'work',revision:v.revision,work:v.daily!.work[0]!.id,change:{kind:'destination',additional:false,route:editorial}});
}
it('separates two destinations for one asset and checks approval again before handoff',async()=>{
  const f=setup();
  let v=await keptIdea(f);
  const work=v.daily!.work[0]!.id;
  v=await f.call({action:'run',revision:v.revision,check:'plan'});
  expect(v.daily!.work[0]!.draft?.text).toContain(editorial.asset);
  expect(v.daily!.work[0]!.draft?.text.split('\n\n')).toContain('Example · '+editorial.asset);
  expect(v.history[0]?.contribution).toBe(work);
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'destination',additional:true,
    route:{...editorial,name:'Guest show',url:'https://show.example',channel:'pitch'}}});
  const pitch=v.daily!.work[0]!.id;
  expect(v.daily!.used).toBe(2);
  v=await f.call({action:'work',revision:v.revision,work:pitch,change:{kind:'prepare'}});
  expect(v.daily!.work[0]!.draft?.text).toContain('Guest show');
  expect(v.daily!.work[1]!.draft?.channel).toBe('article');
  const before=v.revision;
  v=await f.call({action:'work',revision:v.revision,work:pitch,change:{kind:'block'}});
  await expect(f.call({action:'work',revision:before,work,change:{kind:'check'}})).rejects.toThrow(/changed/);
  await expect(f.call({action:'work',revision:v.revision,work:pitch,change:{kind:'check'}})).rejects.toThrow(/Closed/);
  await expect(f.call({action:'work',revision:v.revision,work,change:{kind:'check'}})).resolves.toEqual(v);
  const library=guide();
  library.notes='New requirements';
  v=await f.call({action:'library',revision:v.revision,change:{kind:'import',library}});
  await expect(f.call({action:'work',revision:v.revision,work,change:{kind:'check'}})).rejects.toThrow(/Verify/);
});
it('respects human-only writing and source restrictions even on a manual link, with no prompt leakage from ideas',async()=>{
  const f=setup();
  let v=await keptIdea(f,'slot_2');
  const work=v.daily!.work[0]!.id;
  for(const route of [{...editorial,policy:'human' as const},{...editorial,url:'https://news.ycombinator.com/item?id=22'}]) {
    v=await f.call({action:'work',revision:v.revision,work,change:{kind:'destination',additional:false,route}});
    await expect(f.call({action:'work',revision:v.revision,work,change:{kind:'prepare'}})).rejects.toThrow(/Human|Research/);
    v=await f.call({action:'run',revision:v.revision,check:'plan'});
    expect(v.daily!.work[0]!.draft).toBeUndefined();
  }
  expect(f.generate).not.toHaveBeenCalled();
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'destination',additional:false,route:editorial}});
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'prepare'}});
  expect(v.daily!.work[0]!.draft?.author).toBe('model');
  const input=JSON.stringify(f.generate.mock.calls);
  expect(input).toContain('Roster export');
  expect(input).not.toMatch(/private-limit|internal-only|private invitation|Capabilities.md/);
  expect(v.usage.calls).toBe(1);
});

async function replyChoice() {
  const f=setup();
  const p:GrowthProfile={...upgraded,review:{goal:'conversations',capacity:3,success:{kind:'reply',target:1}},
    model:'off',sources:['forum'],forum:{host:'community.example.org',replies:true},competitors:[],channels:['reply'],plan:false};
  let v=await f.call({action:'save',revision:0,profile:p});
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  const {id,url}=v.cases[0]!;
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id}});
  const work=v.daily!.work[0]!.id;
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'destination',additional:false,
    route:{...editorial,channel:'reply',name:'Forum discussion',url}}});
  return {f,id,work,v};
}

it('links an explicit post and the first meaningful response to one find, without counting notes or ads',async()=>{
  const {f,id,work,v:initial}=await replyChoice();
  const entry={work,kind:'action' as const,replyUse:'as_written' as const,date:initial.daily!.today,note:'Private report'};
  await expect(f.call({action:'outcome',revision:initial.revision,entry})).rejects.toThrow(/suggested reply/);
  let v=await f.call({action:'work',revision:initial.revision,work,change:{kind:'prepare'}});
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'check'}});
  v=await f.call({action:'follow_up',revision:v.revision,id,days:3});
  v=await f.call({action:'result',revision:v.revision,id,note:'Private case note about an ad'});
  expect(v.cases[0]?.follow_up).toBeDefined();
  expect(v.daily!.reports[0]!.rows).toEqual([]);
  const response={kind:'reply' as const,work,date:entry.date,note:'They asked for a schedule'};
  await expect(f.call({action:'outcome',revision:v.revision,entry:response})).rejects.toThrow(/original action/);
  await expect(f.call({action:'outcome',revision:v.revision,entry:{...entry,work:id}})).rejects.toThrow(/destination/);
  await expect(f.call({action:'outcome',revision:v.revision,entry},'guest')).rejects.toThrow(/Unpaired/);
  v=await f.call({action:'outcome',revision:v.revision,entry});
  const action=v.daily!.results![0]!;
  expect(action).toMatchObject(entry);
  expect(v.daily!.work[0]?.cases[0]).toBe(id);
  await expect(f.call({action:'outcome',revision:v.revision,entry})).rejects.toThrow(/already recorded/);
  v=await f.call({action:'outcome',revision:v.revision,corrects:action.id,entry:{...entry,replyUse:'rewritten'}});
  expect(v.daily!.results).toMatchObject([{id:action.id,replyUse:'rewritten'}]);
  const due=v.daily!.work[0]!.due;
  expect(due).toBeDefined();
  v=await f.call({action:'outcome',revision:v.revision,entry:{...response,kind:'unrelated',note:'An inbound ad'}});
  expect(v.daily!.reports[0]!.rows[0]?.counts).toEqual({action:1,unrelated:1});
  expect(v.daily!.progress?.count).toBe(0);
  expect(v.daily!.work[0]!.due).toBe(due);
  f.at(start+86400000);
  v=await f.boot().get();
  const later={...response,date:v.daily!.today};
  v=await f.call({action:'outcome',revision:v.revision,entry:later});
  await expect(f.call({action:'outcome',revision:v.revision,entry:later})).rejects.toThrow(/already recorded/);
  expect(v.daily!.work[0]!.due).toBeUndefined();
  expect(v.daily!.progress?.count).toBe(1);
  expect(v.daily!.reports[0]!.rows[0]?.counts).toEqual({action:1,reply:1,unrelated:1});
  v=await f.call({action:'outcome',revision:v.revision,corrects:v.daily!.results![0]!.id,
    entry:{...later,kind:'unrelated',note:'It was a promotion'}});
  expect(v.daily!.progress?.count).toBe(0);
  expect(v.daily!.reports[0]!.rows[0]?.counts).toEqual({action:1,unrelated:1});
  expect(JSON.stringify([f.service.status(),f.db.prepare('SELECT * FROM automation_growth').all(),f.fetch.mock.calls]))
    .not.toMatch(/Private report|Private case note|inbound ad/);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.generate).not.toHaveBeenCalled();
});

it('preserves a skip reason on the unsent draft without turning it into an action',async()=>{
  const {f,work,v:initial}=await replyChoice();
  let v=await f.call({action:'work',revision:initial.revision,work,change:{kind:'prepare'}});
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'edit',title:'New title',text:'New text'}});
  const entry={work,kind:'skipped' as const,date:v.daily!.today,note:'The answer was already there'};
  await expect(f.call({action:'outcome',revision:v.revision,entry:{...entry,kind:'action',replyUse:'as_written'}}))
    .rejects.toThrow(/suggested reply/);
  await expect(f.call({action:'outcome',revision:v.revision,entry:{...entry,note:' '}})).rejects.toThrow(/note/);
  await expect(f.call({action:'outcome',revision:v.revision,entry:{...entry,replyUse:'rewritten'}})).rejects.toThrow();
  v=await f.call({action:'outcome',revision:v.revision,entry});
  expect(v.daily!.work[0]?.closed).toBe(start);
  expect(v.daily!.work[0]?.due).toBeUndefined();
  expect(v.daily!.results).toMatchObject([entry]);
  expect(v.daily!.reports[0]!.rows[0]?.counts).toEqual({skipped:1});
  for(const kind of ['action','reply','skipped'] as const) {
    await expect(f.call({action:'outcome',revision:v.revision,entry:{...entry,kind}})).rejects.toThrow();
  }
  expect(await f.boot().get()).toEqual(v);
});

it('credits a late reply once, corrects outcomes and keeps deliveries and declines separate through a scheduled week',async()=>{
  const f=setup();
  let v=await keptIdea(f);
  const work=v.daily!.work[0]!.id;
  v=await f.call({action:'run',revision:v.revision,check:'plan'});
  expect(v.daily?.reports[0]?.rows).toEqual([]);
  const action={work,kind:'action' as const,note:'Published independently',date:v.daily!.today};
  const rev=v.revision;
  v=await f.call({action:'outcome',revision:rev,entry:action});
  await expect(f.call({action:'outcome',revision:rev,entry:action})).rejects.toThrow(/changed/);
  await expect(f.call({action:'work',revision:v.revision,work,change:{kind:'edit',title:'Replacement',text:'Replacement'}})).rejects.toThrow(/used/);
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'destination',additional:true,
    route:{...editorial,channel:'pitch',url:'https://show.example'}}});
  const pitch=v.daily!.work[0]!.id;
  v=await f.call({action:'outcome',revision:v.revision,entry:{...action,work:pitch,note:'Sent'}});
  v=await f.call({action:'outcome',revision:v.revision,entry:{...action,work:pitch,kind:'decline',note:'No openings'}});
  expect(v.daily?.work[0]!.due).toBeUndefined();
  expect(v.daily?.work[1]!.due).toBeDefined();
  v=await f.call({action:'start',revision:v.revision});
  f.at(Date.parse('2026-12-24T12:00-08:00'));
  for(const note of ['First question','Second question']) v=await f.call({action:'outcome',revision:v.revision,
    entry:{work,kind:'reply',date:'2026-12-24',note}});
  f.at(Date.parse('2026-12-25T08:01-08:00'));
  await f.tick();
  v=await f.get();
  expect(v.history[0]?.checks).toContain('performance');
  expect(v.daily!.reports[0]!.rows).toMatchObject([{counts:{reply:1}}]);
  expect(v.daily!.reports[1]!.rows).toMatchObject([{counts:{action:1,reply:1}},{counts:{action:1,decline:1}}]);
  v=await f.call({action:'outcome',revision:v.revision,corrects:v.daily!.results![0]!.id,
    entry:{work,kind:'invitation',date:'2026-12-24',note:'Invited to speak'}});
  expect(v.daily!.reports[0]!.rows[0]?.counts).toEqual({reply:1,invitation:1});
  expect(v.daily!.adviceText).toContain('invitation');
  v=await f.call({action:'advice',revision:v.revision,decision:'keep'});
  expect(v.daily?.advice?.decision).toBe('keep');
  expect(v.profile?.review).toEqual({goal:'placements',capacity:4});
});

it('counts only post-enrollment resolved intakes, reconciles changes, and stops reading on revocation',async()=>{
  const {db}=fixture();
  ensureReceptionSchema(db);
  const endpoint={kind:'intake_form',enabled:true,endpoint_id:'opted',expires_at:null,revoked_at:null,
    metadata:{display_name:'Owner form',private_key:'link-secret'}} as unknown as NonNullable<ReturnType<Parameters<typeof growthReception>[1]['findById']>>;
  let enabled=true;
  const access=growthReception(db,{list:()=>[endpoint],findById:id=>enabled&&id==='opted'?endpoint:null});
  const read=vi.spyOn(access,'read');
  const insert=db.prepare(`INSERT INTO reception_form_submission
    (submission_id,endpoint_id,form_definition_id,submitted_at,submission_blob_encrypted,schema_version,processing_outcome,resolved_target_kind,resolved_target_id)
    VALUES (?,?,'form',?,'private-answers',1,'processed','note',?)`);
  insert.run('old','opted',start-1,'note-id');
  const f=setup(access);
  let v=await keptIdea(f);
  v=await f.call({action:'reception',revision:v.revision,change:{kind:'forms'}});
  expect(v.forms).toEqual([{id:'opted',name:'Owner form'}]);
  v=await f.call({action:'reception',revision:v.revision,change:{kind:'connect',endpoint:'opted'}});
  insert.run('other','different',start+1,'note-id');
  insert.run('held','opted',start+1,null);
  insert.run('new','opted',start+2,'note-id');
  f.at(start+100);
  const check=async()=>{v=await f.call({action:'run',revision:v.revision,check:'performance'});};
  await check(); await check();
  expect(v.daily!.form!.receipts).toEqual([{id:'new',at:start+2}]);
  expect(JSON.stringify(v)).not.toMatch(/private-answers|note-id|link-secret/);
  const work=v.daily!.work[0]!.id;
  const published={kind:'action' as const,date:v.daily!.today,work,note:'Published'};
  f.at(start+86400000);
  const later={...published,date:(await f.get()).daily!.today};
  v=await f.call({action:'outcome',revision:v.revision,entry:later});
  const corrects=v.daily!.results![0]!.id;
  await expect(f.call({action:'reception',revision:v.revision,change:{kind:'attribute',id:'new',work}})).rejects.toThrow(/submission date/);
  v=await f.call({action:'outcome',revision:v.revision,entry:published,corrects});
  v=await f.call({action:'reception',revision:v.revision,change:{kind:'attribute',id:'new',work}});
  expect(v.daily?.form?.receipts[0]?.work).toBe(work);
  await expect(f.call({action:'outcome',revision:v.revision,entry:later,corrects})).rejects.toThrow(/predates/);
  expect(v.daily?.reports[0]?.rows[0]?.counts).toEqual({action:1});
  db.prepare("UPDATE reception_form_submission SET processing_outcome='spam' WHERE submission_id='new'").run();
  await check();
  expect(v.daily?.form?.receipts).toEqual([]);
  enabled=false;
  expect((await f.get()).daily?.form?.unavailable).toBe(true);
  await check();
  expect(v.history[0]?.issues.join()).toContain('Reception');
  v=await f.call({action:'reception',revision:v.revision,change:{kind:'disconnect'}});
  read.mockClear();
  await check();
  expect(read).not.toHaveBeenCalled();
  expect(v.daily?.form).toBeUndefined();
});

it('matches selected feeds locally without traffic, follows no links and explains duplicate, bad and unavailable reads',async()=>{
  const f=setup(),feeds=['https://paper.example/rss','https://industry.example/atom'];
  const p:GrowthProfile={...upgraded,sources:['feed'],responses:false,feeds};
  await expect(f.call({action:'save',revision:0,profile:p})).rejects.toThrow(/version 2/);
  f.install(2);
  let v=await f.call({action:'save',revision:0,profile:p});
  f.fetch.mockResolvedValue([{title:'Hotel rostering for the weekend',url:'https://industry.example/story?utm_source=test',excerpt:'Schedules'}]);
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(f.fetch.mock.calls.map(r=>r[1])).toEqual(feeds);
  expect(v.cases).toMatchObject([{source:'feed',url:'https://industry.example/story',feed:feeds[0],drafts:[]}]);
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(v.history[0]?.notes.join()).toContain('Already in review');
  f.fetch.mockRejectedValueOnce(new FeedError('malformed')).mockRejectedValueOnce(new FeedError('unavailable'));
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(v.history[0]?.issues.join()).toMatch(/RSS.*unavailable/);
  expect(f.generate).not.toHaveBeenCalled();
});

it('keeps linked evidence through a full queue and archives only after the last contribution closes',async()=>{
  const f=setup();
  let v=await f.call({action:'save',profile:upgraded,revision:0});
  for(let i=0;i<60;i++) v=await f.call({action:'capture',revision:v.revision,title:'Seat '+i,url:'https://example.org/'+i,excerpt:'Proposal'});
  const id=v.cases[0]!.id;
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id}});
  const work=v.daily!.work[0]!.id;
  await expect(f.call({action:'choose',revision:v.revision,decision:{kind:'archive',id}})).rejects.toThrow(/Close/);
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(v.history[0]?.issues.join()).toMatch(/full/);
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'close'}});
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'archive',id}});
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(v.cases).toHaveLength(60);
  expect(v.daily?.archive?.[0]).toMatchObject({id,title:'Seat 59'});
  expect(v.daily?.work[0]?.cases).toContain(id);
},15000);

// Labels precede scoring. The only permitted first step is to check the
// selected show's guest rules. All other shows concern unrelated topics.
it('retains useful days and removes irrelevant top-three suggestions on frozen software and bakery searches',async()=>{
  const scenarios=[
    {business:'Inbox project',audience:'self-hosters',topic:'mail approvals',good:'Mail approvals for self-hosters'},
    {business:'Bread studio',audience:'bakers',topic:'bread waste',good:'Bread waste for bakers'},
  ];
  const score=[{misses:0,useful:0},{misses:0,useful:0}];
  for(const scenario of scenarios) for(const quiet of [false,true]) {
    const shows=(quiet?[]:[scenario.good]).concat(['Week in football','Local railways','Comet of the month']);
    const frozen=shows.map((collectionName,i)=>({collectionId:i+1,collectionName,artistName:'Editorial team',
      collectionViewUrl:'https://podcasts.apple.com/us/podcast/edition/id'+(i+1),releaseDate:new Date(start).toISOString()}));
    for(const [index,tally] of score.entries()) {
      const f=setup();
      f.fetch.mockResolvedValue({results:frozen});
      const p:GrowthProfile={...profile,model:'off',business:scenario.business,audience:scenario.audience,topics:[scenario.topic],
        sources:['podcasts'],channels:['pitch'],plan:false,responses:false,competitors:[],
        ...(index===1&&{review:{goal:'placements',capacity:3}})};
      const saved=await f.call({action:'save',profile:p,revision:0});
      const v=await f.call({action:'run',revision:saved.revision,check:'discover'});
      const picks=v.daily?v.daily.groups.filter(g=>g.shortlist).map(g=>v.cases.find(c=>c.id===g.cases[0])!):
        [...v.cases].sort((a,b)=>b.score-a.score).slice(0,3);
      tally.misses+=picks.filter(c=>c.title!==scenario.good).length;
      tally.useful+=Number(picks.some(c=>c.title===scenario.good));
      if(v.daily) {
        expect(picks.length).toBe(quiet?0:1);
        if(!quiet) expect(v.daily.groups[0]?.step).toMatch(/guidelines/);
        expect(v.cases.flatMap(c=>c.drafts)).toEqual([]);
      }
      expect(f.generate).not.toHaveBeenCalled();
    }
  }
  expect(score).toEqual([{misses:10,useful:2},{misses:0,useful:2}]);
});

// Every Apple Podcasts listing shares one domain. Each show is still its own place to pitch.
it('suggests up to three different shows, and a contact block or an open pitch covers one show',async()=>{
  const f=setup();
  const listing=(id:number)=>'https://podcasts.apple.com/us/podcast/rostering-show/id'+id;
  const names=['Rostering at the desk','Rostering before breakfast','Rostering by numbers','Rostering in winter'];
  f.fetch.mockResolvedValue({results:names.map((collectionName,i)=>({collectionId:i+1,collectionName:collectionName+' '+['alpha','bravo','delta','gamma'][i],
    artistName:'Host '+i,collectionViewUrl:listing(i+1)+'?uo=4',releaseDate:new Date(start).toISOString()}))});
  const saved=await f.call({action:'save',revision:0,profile:{...profile,model:'off',sources:['podcasts'],channels:['pitch'],competitors:[],
    responses:false,plan:false,review:{goal:'placements',capacity:7}}});
  let v=await f.call({action:'run',revision:saved.revision,check:'discover'});
  const shown=()=>v.daily!.groups.filter(g=>g.shortlist).map(g=>v.cases.find(c=>c.id===g.cases[0])!);
  expect(shown()).toHaveLength(3);
  const [first,second]=shown();
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'block',id:first!.id}});
  expect(v.daily?.blocked).toEqual([growthSite(first!.url)]);
  expect(shown()).toHaveLength(3);
  expect(shown().map(c=>c.id)).not.toContain(first!.id);
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id:second!.id}});
  v=await f.call({action:'work',revision:v.revision,work:v.daily!.work[0]!.id,change:{kind:'destination',additional:false,route:{
    name:'The second show',url:second!.url,audience:'Hotel owners',channel:'pitch',format:'text',rules:'Guests by email.',policy:'assisted',
    step:'Write to the host.',proof:profile.evidence[0]!}}});
  expect(shown()).toHaveLength(2);
  const work=v.daily!.work[0]!.id;
  v=await f.call({action:'outcome',revision:v.revision,entry:{kind:'action',work,date:v.daily!.today,note:'Wrote to the host.'}});
  expect(v.daily!.reports[0]!.rows.map(r=>r.name)).toEqual(['The second show · Creator pitch']);
});

it('counts a direct question about the audience as relevant without a word like how or help',async()=>{
  const f=setup();
  const row=(objectID:string,title:string)=>({title,objectID,created_at:new Date(start).toISOString()});
  f.fetch.mockResolvedValue({hits:[row('1','Should small hotels let guests check out on their own?'),row('2','Hotels report a busy winter'),row('3','Should a compiler warn twice?')]});
  const saved=await f.call({action:'save',revision:0,profile:{...profile,model:'off',topics:['front desk'],competitors:[],sources:['hn'],channels:['article'],
    responses:false,plan:false,review:{goal:'conversations',capacity:7}}});
  const v=await f.call({action:'run',revision:saved.revision,check:'discover'});
  expect(v.cases.map(c=>c.title)).toEqual(['Should small hotels let guests check out on their own?']);
});

it('says a fact once when the model copies it before its number, and tells it what it cannot know',()=>{
  const fact='Rosters are checked twice. A person signs each one.', p={...profile,evidence:[{url:'https://example.com/a',fact}]};
  const say=(text:string)=>modelDraft({title:'Rosters',text},p,'pitch',1)?.text;
  for(const copy of ['',fact+'\n\n','Rosters are checked twice. ','A person signs each one '])
    expect(say('Hello.\n\n'+copy+'[[1]]')).toBe('Hello.\n\n'+fact+' (https://example.com/a)');
  expect(say('We check rosters. [[1]]')).toBe('We check rosters. '+fact+' (https://example.com/a)');
  expect(say('Rosters are checked twice. No number.')).toBeUndefined();
  expect(say('[[2]]')).toBeUndefined();
  const item={title:'Rota',excerpt:'',source:'podcasts'} as GrowthCase;
  expect(draftInput(p,item,'pitch',1)['llm.system_prompt']).toContain('Never write that they did.');
});

it('still suggests a thread where only people may write, and never drafts for it',async()=>{
  const f=setup();
  const ask=async(channels:GrowthProfile['channels'])=>{
    const saved=await f.call({action:'save',campaign:'new',revision:0,profile:{...profile,campaignName:channels.join(' '),model:'off',competitors:[],sources:['forum'],
      forum:{host:'forum.example.org',replies:false},channels,responses:false,plan:false,review:{goal:'conversations',capacity:7}}});
    return f.call({action:'run',campaign:saved.campaign!,revision:saved.revision,check:'discover'});
  };
  let v=await ask(['reply','article']);
  const group=v.daily!.groups[0]!;
  expect(group).toMatchObject({shortlist:true,step:expect.stringMatching(/write your own reply/)});
  v=await f.call({action:'choose',campaign:v.campaign!,revision:v.revision,decision:{kind:'keep',id:group.cases[0]!}});
  const work=v.daily!.work[0]!.id;
  v=await f.call({action:'work',campaign:v.campaign!,revision:v.revision,work,change:{kind:'destination',additional:false,route:{name:'The forum',url:v.cases[0]!.url,
    audience:'Hotel owners',channel:'reply',format:'text',rules:'No AI text.',policy:'human',step:'Write a reply.',proof:profile.evidence[0]!}}});
  expect(v.daily!.holds[work]).toMatch(/Human writing only/);
  await expect(f.call({action:'work',campaign:v.campaign!,revision:v.revision,work,change:{kind:'prepare'}})).rejects.toThrow();
  expect((await ask(['article'])).daily!.groups[0]).toMatchObject({shortlist:false});
});

it('asks a public forum no more than twice a second, so no topic goes unanswered',async()=>{
  const f=setup();
  const asked:number[]=[];
  f.fetch.mockImplementation(async()=>{
    asked.push(performance.now());
    if(asked.filter(t=>t>performance.now()-1000).length>2) throw new Error('429');
    return {topics:[],posts:[]};
  });
  const saved=await f.call({action:'save',revision:0,profile:{...profile,model:'off',topics:['rostering','night shifts','holiday cover'],competitors:[],
    sources:['forum'],forum:{host:'forum.example.org',replies:false},channels:['article'],responses:false,plan:false,review:{goal:'conversations',capacity:7}}});
  const v=await f.call({action:'run',revision:saved.revision,check:'discover'});
  expect(asked).toHaveLength(3);
  expect(v.history[0]!.issues).toEqual([]);
});

it('names one show inside a directory, and an earlier block of the whole directory still covers it',()=>{
  const show='https://podcasts.apple.com/us/podcast/rostering-show/id18?uo=4';
  expect([show,'https://www.Example.org/a/id18','https://podcasts.apple.com/us/charts'].map(growthSite))
    .toEqual(['podcasts.apple.com/id18','example.org','podcasts.apple.com']);
  const desk=(blocked:string[],otherBlocks?:GrowthDesk['otherBlocks']):GrowthDesk=>({work:[],muted:[],blocked,...(otherBlocks&&{otherBlocks})});
  expect(growthContactBlocked(desk(['podcasts.apple.com']),growthSite(show))).toBe(true);
  expect(growthContactBlocked(desk([],[{domain:'podcasts.apple.com',campaign:'Older'}]),growthSite(show))).toBe(true);
  expect(growthContactBlocked(desk(['podcasts.apple.com/id19']),growthSite(show))).toBe(false);
});

const issue=(n:number,title:string,more:object={})=>({html_url:'https://github.com/Acme/Rota/issues/'+n,title,state:'open',locked:false,
  user:{type:'User'},created_at:new Date(start-n*3600000).toISOString(),body:'### Checklist\n- [x] I searched first\n\nWe run a hotel.',...more});
it('reads open issues in the projects the owner names, from people, and leaves each project’s rules to the owner',async()=>{
  const f=setup();
  const deep='### What happened\n'+'The night team asked again. '.repeat(20)+'Then we tried rostering by phone and it failed.';
  const p:GrowthProfile={...upgraded,topics:['rostering'],competitors:[],sources:['github'],responses:false,
    github:{projects:['https://github.com/Acme/Rota/','acme/rota','cedar/desk'],replies:false}};
  await expect(f.call({action:'save',revision:0,profile:p})).rejects.toThrow(/version 3/);
  f.install(3);
  for(const projects of [[],['acme'],['acme/rota is:closed'],['a/1','a/2','a/3','a/4','a/5','a/6']])
    await expect(f.call({action:'save',revision:0,profile:{...p,github:{projects,replies:false}}})).rejects.toThrow(/owner\/name|GitHub project/);
  let v=await f.call({action:'save',revision:0,profile:p});
  expect(v.profile?.github?.projects).toEqual(['Acme/Rota','cedar/desk']);
  f.fetch.mockResolvedValue({items:[issue(1,'Who plans the night shift?',{body:deep}),issue(2,'Rostering export',{pull_request:{}}),
    issue(3,'Rostering is locked',{locked:true}),issue(4,'Rostering report',{user:{type:'Bot'}}),
    issue(5,'Rostering elsewhere',{html_url:'https://github.com/other/rota/issues/5'}),issue(6,'Old rostering',{created_at:'2025-01-01T00:00:00Z'})]});
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(f.fetch.mock.calls).toEqual([['github','"rostering" is:issue is:open repo:Acme/Rota repo:cedar/desk',undefined,expect.any(Function)]]);
  expect(v.cases).toMatchObject([{title:'Who plans the night shift?',excerpt:expect.stringMatching(/^… The night team .*rostering by phone/)}]);
  expect(v.daily?.groups).toMatchObject([{shortlist:true,step:expect.stringMatching(/own reply. AI drafts are off for this project/)}]);
  const c=v.cases[0]!;
  await expect(f.call({action:'watch',revision:v.revision,id:c.id})).rejects.toThrow();
  const channels=(replies:boolean)=>(['reply','pitch','article'] as const).filter(k=>growthCanDraft(c,k,{...p,github:{projects:['acme/rota'],replies}}));
  expect([channels(false),channels(true)]).toEqual([['article'],['reply','article']]);
  // A block covers this project. An older one on all of GitHub still counts.
  v=await f.call({action:'choose',revision:v.revision,decision:{kind:'block',id:c.id}});
  expect(v.daily?.blocked).toEqual(['github.com/acme/rota']);
  expect(growthContactBlocked({work:[],muted:[],blocked:['github.com']},growthSite(c.url))).toBe(true);
  f.fetch.mockRejectedValue(new GrowthReadError('GitHub limits searches.'));
  v=await f.call({action:'save',revision:v.revision,profile:{...p,topics:['rostering','night shifts']}});
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(v.history[0]?.issues).toEqual(['GitHub limits searches.']);
});

describe('D-431 · campaign criteria at the public read and review boundaries',()=>{
  const wide:GrowthProfile={...upgraded,sources:['github'],topics:['rostering'],competitors:[],responses:false,
    github:{projects:[],all:true,replies:false},criteria:{state:'any',createdDays:0,activeHours:48,minReplies:1,maxReplies:10,
      keywords:[{text:'private veto',mode:'exclude'},{text:'weekend',mode:'prefer'}],
      contacted:'exclude',login:'owner',maintainer:'prefer',solved:'exclude'}};
  const active={updated_at:new Date(start-3600000).toISOString(),comments:1};
  const sample=(who:string,body:string,partial=false)=>({author:'opener',partial,comments:[
    {user:{login:who,type:'User'},author_association:who==='dev'?'MEMBER':'NONE',body}]});
  it('stops before sending a search when permission changes while waiting for a GitHub slot',async()=>{
    const f=setup(); f.install(4);
    const v=await f.call({action:'save',revision:0,profile:wide});
    let sent=false;
    f.fetch.mockImplementationOnce(async (_read,_term,_host,guard)=>{
      await Promise.resolve();
      f.grant(false);
      guard?.();
      sent=true;
      return {items:[]};
    });
    await expect(f.call({action:'run',revision:v.revision,check:'discover'})).rejects.toMatchObject({code:'forbidden'});
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(sent).toBe(false);
  });
  it('requests scope explicitly, keeps local terms private and checks comments only after cheap eligibility checks',async()=>{
    const f=setup();
    f.install(3);
    await expect(f.call({action:'save',revision:0,profile:wide})).rejects.toThrow(/version 4/);
    f.install(4);
    for(const bad of [{...wide,review:undefined},{...wide,github:{...wide.github!,replies:true}},
      {...wide,sources:['hn'],github:undefined},{...wide,github:{...wide.github!,all:'yes'}}])
      await expect(f.call({action:'save',revision:0,profile:bad as GrowthProfile})).rejects.toThrow();
    let v=await f.call({action:'save',revision:0,profile:wide});
    expect(v.can_github_comments).toBe(true);
    const old=new Date(start-40*86400000).toISOString();
    f.fetch.mockImplementation(async (read,term)=>{
      if(read==='github') return {items:[
        issue(1,'Rostering for hotels',{...active,state:'closed',created_at:old}),
        issue(2,'Rostering private veto',active),issue(3,'Rostering',{...active,comments:0}),
        issue(4,'Rostering',{...active,updated_at:old}),issue(5,'Rostering weekends',active),
        issue(6,'Rostering on a weekend',active),issue(7,'Rostering round two',active),
        issue(8,'Rostering with teams',active),issue(9,'Rostering teams',{...active,comments:13})]};
      if(term.endsWith('/5')) return sample('owner','I answered this.');
      if(term.endsWith('/6')) return sample('dev','Which step is unclear?');
      if(term.endsWith('/7')) return sample('opener','This fixed it for me.');
      if(term.endsWith('/8')) return sample('dev','Which time zone?',true);
      return sample('person','Can you share a sample?');
    });
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.fetch.mock.calls[0]![1]).toBe('"rostering" is:issue updated:>='+new Date(start-48*3600000).toISOString().slice(0,10)+' comments:1..10');
    expect(f.fetch.mock.calls.slice(1).map(([read,term])=>[read,term.split('/').at(-1)]).sort())
      .toEqual(['1','5','6','7','8'].map(n=>['githubComments',n]));
    expect(v.cases.map(c=>c.url.split('/').at(-1)).sort()).toEqual(['1','6']);
    expect(v.daily?.groups[0]?.cases[0]).toBe(v.cases.find(c=>c.url.endsWith('/6'))?.id);
    expect(f.generate).not.toHaveBeenCalled();
    const kept=v.cases.find(c=>c.url.endsWith('/6'))!;
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'keep',id:kept.id}});
    const trial=await f.call({action:'rehearse',revision:v.revision,
      profile:{...wide,criteria:{state:'closed',createdDays:0}}});
    expect(trial.criteria_preview).toEqual({accepted:1,excluded:1,keptExcluded:1});
    expect((await f.get()).profile?.criteria).toEqual(wide.criteria);
    expect(f.fetch).toHaveBeenCalledTimes(6);
  });

  it('keeps preferred ranges out of the public query, admits busy issues and ranks an unanswered one first',async()=>{
    const f=setup(); f.install(3);
    const priority:GrowthProfile={...wide,criteria:{state:'open',stateMode:'prefer',
      maxReplies:0,repliesMode:'prefer',activeHours:6,activityMode:'prefer'}};
    let v=await f.call({action:'save',revision:0,profile:priority});
    f.fetch.mockResolvedValueOnce({items:[
      issue(1,'Rostering help for shops',{...active,comments:4,state:'closed'}),
      issue(2,'Rostering for hotels?',{...active,comments:15}),
      issue(3,'Rostering calendars',{...active,comments:0})]});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.fetch.mock.calls).toEqual([['github','"rostering" is:issue',undefined,expect.any(Function)]]);
    expect(v.cases).toHaveLength(3);
    expect(v.daily?.groups[0]?.cases[0]).toBe(v.cases.find(c=>c.url.endsWith('/3'))?.id);
    expect(v.cases.find(c=>c.url.endsWith('/1'))?.issue?.state).toBe('closed');
    v=await f.call({action:'save',revision:v.revision,profile:{...priority,criteria:{maxReplies:0}}});
    expect(v.daily?.groups.flatMap(g=>g.cases)).toHaveLength(1);
    v=await f.call({action:'save',revision:v.revision,profile:{...priority,criteria:{state:'any'}}});
    expect(v.daily?.groups.flatMap(g=>g.cases)).toHaveLength(3);
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('allows zero replies without reading comments, and never reuses a prior login’s evidence',async()=>{
    const f=setup(); f.install(4);
    const mine={...wide,criteria:{contacted:'exclude' as const,login:'owner'}};
    let v=await f.call({action:'save',revision:0,profile:mine});
    f.fetch.mockResolvedValueOnce({items:[issue(1,'Rostering hotels',{comments:0}),issue(2,'Rostering shifts',active)]})
      .mockRejectedValueOnce(Error('No comments available.'));
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.fetch.mock.calls.map(c=>c[0])).toEqual(['github','githubComments']);
    expect(v.cases).toMatchObject([{issue:{comments:0,discussion:{contacted:false}}}]);
    expect(v.history[0]?.issues.join(' ')).toMatch(/comments/);
    v=await f.call({action:'save',revision:v.revision,profile:{...mine,criteria:{...mine.criteria,login:'other'}}});
    expect(v.cases[0]?.issue?.discussion?.contacted).toBeUndefined();
  });
});

describe('Sorting finds with AI',()=>{
  const p:GrowthProfile={...upgraded,topics:['rostering'],competitors:[],sources:['hn'],responses:false,plan:false,performance:false,
    channels:['article'],sort:true,daily_calls:2,daily_tokens:20000,review:{goal:'custom',objective:'private-goal',capacity:7}};
  const posts:string[]=[];
  const hits=(...titles:string[])=>({hits:titles.map(title=>{
    if(!posts.includes(title)) posts.push(title);
    return {...question,title,objectID:String(100+posts.indexOf(title)),story_text:''};
  })});
  /** What the AI was shown, and an answer that keeps every title with "guests" in it. */
  const shown=(input:Record<string,unknown>)=>(JSON.parse(input['llm.prompt'] as string).prior_tool_calls as {result:Record<string,unknown>}[]).map(t=>t.result);
  const sorter:GrowthDeps['generate']=async(input,authorize)=>{
    authorize();
    const finds=shown(input)[1]!.finds as {n:number;title:string}[];
    return {body:JSON.stringify({finds:finds.map(({n,title})=>title.includes('guests')?{n,pile:'answer',why:'They ask how to plan around guests.'}:
      {n,pile:'none',why:'Only news.'})}),usage:{total_tokens:3000}};
  };

  it('needs the new review and an AI, and an earlier setup never starts it',async()=>{
    const f=setup();
    for(const bad of [{...p,model:'off'},{...p,review:undefined},{...p,sort:false}])
      await expect(f.call({action:'save',revision:0,profile:JSON.parse(JSON.stringify(bad))})).rejects.toThrow(/sort finds/i);
    const {sort:_,...earlier}=p;
    let v=await f.call({action:'save',revision:0,profile:earlier});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases).toHaveLength(1);
    expect(f.generate).not.toHaveBeenCalled();
  });

  it('counts finds at dispatch per campaign day, even across reopens, changing the limit and a provider error',async()=>{
    const f=setup();
    const capped={...p,criteria:{maxDaily:2}};
    f.generate.mockImplementation(sorter);
    f.fetch.mockResolvedValue(hits('Rostering guests A','Rostering guests B','Rostering guests C'));
    let v=await f.call({action:'save',revision:0,profile:capped});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.usage).toMatchObject({evaluated:2,calls:1});
    expect(shown(f.generate.mock.calls[0]![0])[1]!.finds).toHaveLength(2);
    const reopened=f.boot();
    v=await reopened.call({action:'save',revision:v.revision,profile:capped});
    v=await reopened.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(v.cases).toHaveLength(3);
    expect(v.cases.filter(c=>!c.sorted)).toHaveLength(1);
    f.at(start+86400000);
    f.generate.mockImplementationOnce(async(_,authorize)=>{authorize(); throw Error('Timeout');});
    v=await reopened.call({action:'save',revision:v.revision,profile:{...p,criteria:{maxDaily:1}}});
    v=await reopened.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.usage).toMatchObject({evaluated:1,calls:1,unknown:true});
    expect(f.generate).toHaveBeenCalledTimes(2);
  });

  it('queues what is worth a look, keeps the rest out with its reason and lets the owner bring one back for good',async()=>{
    const f=setup();
    f.generate.mockImplementation(sorter);
    f.fetch.mockResolvedValue(hits('Rostering news','Rostering around guests?','Rostering when guests arrive late?','More rostering news'));
    let v=await f.call({action:'save',revision:0,profile:p});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    const [owner,found]=shown(f.generate.mock.calls[0]![0]);
    expect(owner).toMatchObject({business:'Front desk',facts:[{number:1,text:profile.evidence[0]!.fact}],kept:[],refused:[]});
    expect(found!.finds).toHaveLength(4);
    expect(JSON.stringify(f.generate.mock.calls[0]![0])).not.toContain('private-goal');
    expect(f.generate.mock.calls[0]![2]).toMatchObject({slug:'recued-audience-sort',risk_tier:'read'});
    expect(v.usage).toMatchObject({calls:1,tokens:3000});
    expect(v.cases.map(c=>c.sorted?.pile)).toEqual(['answer','answer']);
    expect(v.daily?.aside?.map(c=>[c.title,c.sorted!.why]).sort()).toEqual([['More rostering news','Only news.'],['Rostering news','Only news.']]);
    expect(v.history[0]).toMatchObject({added:2,issues:[]});
    expect(v.history[0]!.notes).toContain('Sorted by AI · 2 worth a look, 2 set aside.');
    expect(v.history[0]!.discovery?.counts).toMatchObject([{source:'hn',found:4,qualified:4,added:2,aside:2}]);
    // Two people who ask alike need two answers, so they are not one group.
    expect(v.daily?.groups).toHaveLength(2);
    expect(v.daily?.groups[0]).toMatchObject({shortlist:true,step:'Check the rules there, then write your own answer'});
    const back=v.daily!.aside!.find(c=>c.title==='Rostering news')!;
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'bring_back',id:back.id}});
    await expect(f.call({action:'choose',revision:v.revision,decision:{kind:'bring_back',id:back.id}})).rejects.toThrow(/set aside/);
    expect(v.cases[0]).toMatchObject({id:back.id,title:'Rostering news'});
    v=await f.call({action:'choose',revision:v.revision,decision:{kind:'wrong',id:v.cases.find(c=>c.sorted?.pile==='answer')!.id}});
    // The same finds again cost nothing. A new one is sorted with the owner's choices as examples.
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(f.generate).toHaveBeenCalledTimes(1);
    f.fetch.mockResolvedValue(hits('Rostering news','Rostering for guests with pets?'));
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    const again=shown(f.generate.mock.calls[1]![0]);
    expect(again[0]).toMatchObject({kept:['Rostering news'],refused:[expect.stringContaining('guests')]});
    expect((again[1]!.finds as {title:string}[]).map(x=>x.title)).toEqual(['Rostering for guests with pets?']);
    expect(v.cases.filter(c=>c.id===back.id)).toHaveLength(1);
  });

  it('sorts open finds from earlier searches too, and says which search never brings anything useful',async()=>{
    const f=setup();
    f.generate.mockImplementation(sorter);
    const {sort:_,...earlier}=p;
    f.fetch.mockResolvedValue(hits('Rostering news','Rostering around guests?'));
    let v=await f.call({action:'save',revision:0,profile:earlier});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases).toHaveLength(2);
    f.fetch.mockResolvedValue(hits(...Array.from({length:8},(_,i)=>'Rostering item '+i)));
    v=await f.call({action:'save',revision:v.revision,profile:p});
    v=await f.call({action:'run',revision:v.revision,check:'discover'});
    expect(v.cases.map(c=>c.title)).toEqual(['Rostering around guests?']);
    expect(v.daily?.aside).toHaveLength(9);
    expect(v.history[0]!.notes.join('\n')).toContain('Hacker News · rostering · 8 finds so far, all set aside.');
  });

  it('falls back to words when the budget is used up, the AI fails or its answer is unusable, and loses no find',async()=>{
    const f=setup();
    const run=async(titles:string[],revision:number)=>{
      f.fetch.mockResolvedValue(hits(...titles));
      return f.call({action:'run',revision,check:'discover'});
    };
    let v=await f.call({action:'save',revision:0,profile:p});
    f.generate.mockImplementation(async(_i,authorize)=>{authorize(); return {body:{finds:[{n:9,pile:'answer'},{n:1,pile:'spam'}]},usage:{total_tokens:10}};});
    v=await run(['Rostering one'],v.revision);
    expect(v.history[0]!.issues).toEqual(['The model did not sort the finds. Ranked finds by words.']);
    f.generate.mockImplementation(async()=>{throw new Error('No key');});
    v=await run(['Rostering two','Rostering three'],v.revision);
    expect(v.history[0]!.issues).toEqual(['AI could not start. Ranked finds by words without spending a call.']);
    f.generate.mockImplementation(async(_i,authorize)=>{authorize(); throw new Error('Timed out');});
    v=await run(['Rostering four','Rostering five','Rostering six'],v.revision);
    expect(v.history[0]!.issues.join()).toContain('AI is on hold until tomorrow. Ranked finds by words.');
    v=await run(['Rostering seven','Rostering eight','Rostering nine','Rostering ten'],v.revision);
    expect(v.history[0]!.notes.join()).toContain('AI budget reached or usage unavailable. Finds are ranked by words.');
    expect(v.usage.calls).toBe(2);
    expect(v.cases).toHaveLength(10);
    expect(v.cases.some(c=>c.sorted)).toBe(false);
  });

  it('takes one verdict for each find it knows and drops links and aliases from the reasons',()=>{
    expect(modelSorting('not json',2)).toBeUndefined();
    expect(modelSorting({finds:[]},2)).toBeUndefined();
    expect(modelSorting({finds:[null,{n:'2',pile:'make',why:' Nobody measured it. '},{n:1,pile:'share',why:'See https://bad.example'},{n:3,pile:'none'},
      {n:0,pile:'none'},{n:1.5,pile:'none'},{n:1,pile:'toString'}]},2)).toEqual([{pile:'share',why:''},{pile:'make',why:'Nobody measured it.'}]);
  });
});

it('keeps an 08:00 daily run through a local clock change and admits one overlapping tick',async()=>{
  const f=setup();
  f.at(Date.parse('2027-03-13T07:30-08:00'));
  let v=await f.call({action:'save',revision:0,profile:{...upgraded,competitors:[],sources:['hn'],responses:false,plan:false,performance:false}});
  v=await f.call({action:'start',revision:v.revision});
  expect(v.next).toBe(Date.parse('2027-03-13T08:00-08:00'));
  f.at(v.next!);
  await Promise.all([f.tick(),f.boot().tick()]);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect((await f.get()).next).toBe(Date.parse('2027-03-14T08:00-07:00'));
});

describe('Private growth campaigns',()=>{
  const secondary:GrowthProfile={...upgraded,campaignName:'Local partnerships',audience:'Local planners',
    sources:['dev'],time:'09:30',competitors:[],responses:false,plan:false,performance:false,model:'off'};

  it('keeps the original schedule and isolates setup, revisions, budgets and due work through restart',async()=>{
    const f=setup();
    let a=await f.call({action:'save',profile:{...profile,responses:false,plan:false,performance:false},revision:0});
    a=await f.call({action:'start',revision:a.revision});
    const create={campaign:'new',profile:secondary,revision:0};
    const sample=await f.call({...create,action:'rehearse'});
    expect(sample.campaigns?.map(c=>c.name)).toEqual([profile.business]);
    expect(f.fetch).not.toHaveBeenCalled();
    let b=await f.call({...create,action:'save'});
    const campaign=b.campaign!;
    expect(b).toMatchObject({state:'manual',next_checks:{},cases:[],history:[],usage:{calls:0}});
    expect(JSON.stringify(f.db.prepare('SELECT * FROM automation_growth_campaign').all())).not.toContain(secondary.campaignName);
    await expect(f.call({...create,action:'save',profile:{...secondary,campaignName:'LOCAL PARTNERSHIPS'}})).rejects.toThrow(/name/);
    await expect(f.call({action:'get',campaign},'guest')).rejects.toThrow('Unpaired');
    b=await f.call({action:'start',campaign,revision:b.revision});
    const restarted=f.boot();
    expect(await restarted.get()).toMatchObject({revision:a.revision,next_checks:a.next_checks,profile:a.profile});
    expect(restarted.service.status().growth?.next).toBe(a.next_checks.discover);
    f.at(a.next_checks.discover!);
    await restarted.tick();
    expect((await restarted.get()).usage.calls).toBe(1);
    expect(await f.call({action:'get',campaign})).toMatchObject({revision:b.revision,history:[],cases:[]});
    f.at(b.next_checks.discover!);
    await Promise.all([f.tick(),restarted.tick()]);
    b=await restarted.call({action:'get',campaign});
    expect(b.history).toHaveLength(1);
    expect(b.cases.map(c=>c.source)).toEqual(['dev']);
    expect(b.usage.calls).toBe(0);
    a=await f.get();
    expect(a.history).toHaveLength(1);
    expect(f.service.status().growth?.ready).toBe(a.ready+b.ready);
    await f.call({action:'clear',revision:a.revision});
    expect(f.service.status().growth).toMatchObject({business:secondary.campaignName,state:'active'});
    expect((await f.get()).profile).toBeUndefined();
    f.install();
    expect(await f.call({action:'get',campaign})).toMatchObject({state:'unavailable',history:[],cases:[]});
    await f.call({action:'clear',campaign,revision:b.revision});
    expect(f.service.status().growth).toBeUndefined();
  });

  it('never recreates a deleted campaign from a late run or applies its stale commands to a sibling',async()=>{
    const f=setup();
    const old=await f.call({action:'save',profile,revision:0});
    const b=await f.call({action:'save',campaign:'new',profile:secondary,revision:0});
    const campaign=b.campaign!;
    let finish!:(result:unknown)=>void;
    f.fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=f.call({action:'run',check:'discover',campaign,revision:b.revision});
    const running=await f.call({action:'get',campaign});
    expect(running.running).toBe(true);
    await f.call({action:'clear',campaign,revision:running.revision});
    const replacement=await f.call({action:'save',campaign:'new',profile:secondary,revision:0});
    expect(replacement.campaign).not.toBe(campaign);
    finish([post]);
    await expect(pending).rejects.toMatchObject({code:'conflict'});
    await expect(f.call({action:'save',campaign,revision:0,profile:secondary})).rejects.toMatchObject({code:'conflict'});
    expect(await f.get()).toMatchObject({revision:old.revision,history:[],cases:[]});
    expect(await f.call({action:'get',campaign:replacement.campaign!})).toEqual(replacement);
  });
});

it('prioritizes a private goal locally and requires current review steps before handoff',async()=>{
  const f=setup();
  let v=await keptIdea(f,'slot_2');
  const work=v.daily!.work[0]!.id;
  const review={goal:'custom' as const,capacity:4,objective:'Private campaign for catering',steps:['Confirm private rates','Check release']};
  const p={...v.profile!,review,campaignName:'Back office'};
  v=await f.call({action:'save',profile:p,revision:v.revision});
  for(const title of ['Rostering','Catering']) v=await f.call({action:'capture',revision:v.revision,
    title,url:'https://example.org/'+title,excerpt:'Hotel managers'});
  expect(v.daily!.groups[0]?.reasons).toContain('Goal · catering');
  v=await f.call({action:'run',check:'discover',revision:v.revision});
  v=await f.call({action:'work',revision:v.revision,work,change:{kind:'prepare'}});
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([f.fetch.mock.calls,f.generate.mock.calls])).not.toMatch(/catering|private rates|Back office/i);
  const change=(change:Extract<GrowthCommand,{action:'work'}>['change'])=>f.call({action:'work',revision:v.revision,work,change});
  await expect(change({kind:'step',index:2,done:true})).rejects.toThrow(/step/);
  for(const index of [0,1]) v=await change({kind:'step',index,done:true});
  await expect(change({kind:'check'})).resolves.toEqual(v);
  v=await change({kind:'step',index:0,done:false});
  await expect(change({kind:'check'})).rejects.toThrow(/review steps/);
  v=await change({kind:'step',index:0,done:true});
  v=await change({kind:'edit',title:'Changed',text:'Different draft'});
  expect(v.daily!.work[0]?.completedSteps).toBeUndefined();
  await expect(change({kind:'check'})).rejects.toThrow(/review steps/);
  v=await change({kind:'step',index:0,done:true});
  v=await f.call({action:'save',profile:{...p,review:{...review,steps:['New requirement']}},revision:v.revision});
  await expect(change({kind:'check'})).rejects.toThrow(/review steps/);
});

it('counts distinct actions toward a local weekly target and preserves custom meanings across corrections',async()=>{
  const f=setup();
  let v=await keptIdea(f);
  const work=v.daily!.work[0]!.id;
  const target=(success:NonNullable<GrowthProfile['review']>['success'])=>f.call({action:'save',revision:v.revision,
    profile:{...v.profile!,review:{...v.profile!.review!,success:success!}}});
  const goal={kind:'milestone' as const,label:'Booked tasting',target:2};
  await expect(target({...goal,label:''})).rejects.toThrow(/custom/);
  await expect(target({...goal,target:0})).rejects.toThrow(/target/);
  v=await target(goal);
  const entry={work,kind:'milestone' as const,note:'Owner confirmation',date:v.daily!.today};
  await expect(f.call({action:'outcome',revision:v.revision,entry})).rejects.toThrow(/action/);
  v=await f.call({action:'outcome',revision:v.revision,entry:{...entry,kind:'action'}});
  for(let i=0;i<2;i++) v=await f.call({action:'outcome',revision:v.revision,entry});
  expect(v.daily?.progress).toEqual({...goal,count:1});
  v=await f.call({action:'run',check:'performance',revision:v.revision});
  expect(v.history[0]?.notes).toContain('This week · Booked tasting · 1 / 2');
  v=await target({...goal,label:'Booked wedding'});
  expect(v.daily?.progress?.count).toBe(0);
  v=await f.call({action:'outcome',revision:v.revision,corrects:v.daily!.results![0]!.id,entry:{...entry,note:'Corrected'}});
  expect(v.daily?.results?.[0]?.metric).toBe('Booked tasting');
  v=await target({kind:'reply',target:3});
  v=await f.call({action:'outcome',revision:v.revision,entry:{kind:'reply',date:entry.date,note:'Unassigned'}});
  expect(v.daily?.progress?.count).toBe(0);
  v=await f.call({action:'outcome',revision:v.revision,corrects:v.daily!.results![1]!.id,entry:{...entry,kind:'reply'}});
  expect(v.daily?.progress?.count).toBe(1);
  f.at(Date.parse('2026-12-21T00:00-08:00'));
  expect((await f.get()).daily?.progress?.count).toBe(0);
});

it('honors a same-site opt-out at dispatch and handoff without copying blocks into other campaigns',async()=>{
  const f=setup();
  let a=await keptIdea(f,'slot_2');
  const work=a.daily!.work[0]!.id;
  const other={...upgraded,campaignName:'Partnerships',website:'https://www.example.org/partners'};
  let b=await f.call({action:'save',campaign:'new',revision:0,profile:other});
  const campaign=b.campaign!;
  b=await f.call({action:'capture',campaign,revision:b.revision,title:'Editors',url:editorial.url,excerpt:'Talk'});
  let dispatched=false;
  f.generate.mockImplementationOnce(async(_,authorize)=>{
    b=await f.call({action:'choose',campaign,revision:b.revision,decision:{kind:'block',id:b.cases[0]!.id}});
    authorize();
    dispatched=true;
    return {body:{}};
  });
  a=await f.call({action:'work',work,revision:a.revision,change:{kind:'prepare'}});
  expect(dispatched).toBe(false);
  expect(a.daily?.holds[work]).toMatch(/blocked/);
  expect(a.usage.calls).toBe(0);
  a=await f.boot().get();
  expect(a.daily?.blocked).toEqual([]);
  expect(a.daily?.otherBlocks).toEqual([{domain:'editors.example',campaign:other.campaignName}]);
  const check=()=>f.call({action:'work',work,revision:a.revision,change:{kind:'check'}});
  await expect(check()).rejects.toThrow(/blocked/);
  const c=await f.call({action:'save',campaign:'new',revision:0,
    profile:{...other,campaignName:'Different business',website:'https://another.example'}});
  expect(c.daily?.otherBlocks).toBeUndefined();
  a=await f.call({action:'acknowledge',revision:a.revision});
  await f.call({action:'choose',campaign,revision:b.revision,decision:{kind:'unblock',value:'editors.example'}});
  expect((await check()).daily?.otherBlocks).toBeUndefined();
});

it('keeps public Discussions account free and brings a private promise back without asking GitHub for comments',async()=>{
  const f=setup();
  const p:GrowthProfile={...profile,review:{goal:'conversations',capacity:3},channels:['reply'],model:'off',
    sources:['feed'],discussions:['Bakery/Rota'],plan:false,responses:false,performance:false};
  await expect(f.call({action:'save',profile:p,revision:0})).rejects.toThrow(/version 2/);
  f.install(2);
  const feed='https://github.com/bakery/rota/discussions.atom';
  f.fetch.mockResolvedValue([{url:'https://github.com/Bakery/Rota/discussions/21',
    title:'Rostering at small hotels',excerpt:'Which shift tools can help with rostering?',published:start}]);
  let v=await f.call({action:'save',profile:p,revision:0});
  v=await f.call({action:'run',revision:v.revision,check:'discover'});
  expect(f.fetch.mock.calls.map(([source,term])=>[source,term])).toEqual([['feed',feed]]);
  const id=v.cases[0]!.id;
  expect(v.daily!.groups[0]).toMatchObject({shortlist:true,cases:[id]});
  expect(v.daily!.groups[0]!.step).toContain('GitHub');
  await expect(f.call({action:'watch',id,revision:v.revision})).rejects.toThrow();
  await expect(f.call({action:'conversation',id,revision:v.revision,change:{state:'promised',tag:'v3',note:'Private'}})).rejects.toThrow();
  const due=start+86400000;
  v=await f.call({action:'conversation',id,revision:v.revision,change:{state:'promised',due,note:'I offered a test of the next build'}});
  expect(v.daily!.attention).toEqual([]);
  await expect(f.call({action:'reviewed',id,revision:v.revision})).rejects.toThrow(/resolve/);
  await expect(f.call({action:'choose',decision:{kind:'archive',id},revision:v.revision})).rejects.toThrow();
  f.at(due);
  v=await f.boot().get();
  expect(v.daily!.attention).toEqual([id]);
  expect(v.cases[0]?.conversation?.note).toContain('test of the next build');
  v=await f.call({action:'conversation',id,revision:v.revision,change:{state:'resolved',note:'They got the test'}});
  expect(v.daily!.attention).toEqual([]);
  expect(v.cases[0]!.conversation?.history.map(e=>e.state)).toEqual(['resolved','promised']);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.generate).not.toHaveBeenCalled();
});
