import { randomBytes } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { createAutomationRequests } from '../automation-requests.js';
import { createMailFollowUpFixture } from '../../__tests__/fixtures/mail-follow-up-fixture.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import type { WsClient } from '../../ws-server.js';

const clean: Array<() => void> = [];
afterEach(() => { while (clean.length) clean.pop()!(); });
const client: WsClient = {ws:null, realm:'test', instance_id:'browser', client_kind:'webclient',
  client_token_id:'paired-owner', display_name:'Owner', connected_at:0};
const setup = async (options?: Parameters<typeof createMailFollowUpFixture>[2]) => {
  const f = createMailFollowUpFixture(undefined,undefined,options);
  clean.push(f.dispose);
  const { db } = f;
  ensureWorkEntitySchema(db);
  db.exec(`CREATE TABLE chat_messages (message_id TEXT PRIMARY KEY, session_id TEXT, role TEXT);
    INSERT INTO chat_messages VALUES ('message','chat','assistant'),('again','chat','assistant')`);
  const key = randomBytes(32);
  const time_zone = 'America/Los_Angeles';
  const boot = () => createAutomationRequests({ db, work: createWorkEntityStore(db), workspace: 'owner',
    key: () => key, owner: () => {}, allow: () => true, zone: () => time_zone, now: f.now,
    mayRead: () => false, mayReadMail: () => true, reply: f.makeService() });
  const service = boot(), timing = { kind: 'once', date: '2026-11-23', time: '11:00' } as const;
  const ask = (id: string) => service.fromAnswer('chat', id, { scope: 'draft_on_no_reply', timing }, [], [f.reference()]);
  await ask('message');
  const start = service.status().starts[0]!;
  const choice = { recipient: 'alex@example.test', start_id: start.id, time_zone, timing };
  return { f, service, start, ask, choice, boot };
};

it('only reuses the hour from a pending draft review of the same selected mail',async()=>{
  const {f,service,boot,choice}=await setup();
  const ref=f.reference();
  const time=()=>boot().pendingReplyTime('chat','message',ref);
  expect(time()).toBe('11:00');
  expect(service.pendingReplyTime('other','message',ref)).toBeUndefined();
  expect(service.pendingReplyTime('chat','again',ref)).toBeUndefined();
  expect(service.pendingReplyTime('chat','message',{...ref,slug:'other'})).toBeUndefined();
  expect(service.pendingReplyTime('chat','message',{...ref,record_id:'other'})).toBeUndefined();
  expect((await f.makeService().list()).watches).toEqual([]);
  expect(f.draftCount()).toBe(0);
  await service.reply(choice,client);
  expect(time()).toBeUndefined();
});

it('can surface an existing watch without ever opening a new draft review for a tracking request',async()=>{
  const {f,service,choice,boot}=await setup();
  const lookup=()=>service.fromAnswer('chat','again',{scope:'draft_on_no_reply',existingOnly:true},[],[f.reference()]);
  const found=()=>boot().status().starts.find(s=>s.message_id==='again');
  await lookup();
  expect(found()).toBeUndefined();
  const watch=await service.reply(choice,client);
  await lookup();
  const card=found()!;
  expect(card.reply?.existing).toMatchObject({id:watch.id,at:watch.check_at});
  expect(card.timing).toBeUndefined();
  await expect(boot().reply({...choice,start_id:card.id},client)).rejects.toThrow(/current reply watch/);
  expect((await f.makeService().list()).watches.map(w=>w.id)).toEqual([watch.id]);
  expect(f.draftCount()).toBe(0);
});

it('preserves one recipient across duplicate approval and restart, without send, handoff or a second watch', async () => {
  const { f, service, start, ask, choice, boot } = await setup();
  expect(start.reply?.recipients).toEqual(['alex@example.test', 'copy@example.test']);
  await expect(service.reply({ ...choice, automation_follows_up: true }, client)).rejects.toThrow();
  await expect(service.reply({ ...choice, recipient: 'stranger@example.test' }, client)).rejects.toThrow();
  const [a, b] = await Promise.all([service.reply(choice, client), service.reply(choice, client)]);
  expect(a).toEqual(b);
  expect(a.automation_follows_up).toBeUndefined();
  await ask('again');
  const existing = service.status().starts.find(s => s.message_id === 'again')!;
  expect(existing.reply?.existing?.id).toBe(a.id);
  await expect(service.reply({ ...choice, start_id: existing.id }, client)).rejects.toThrow();
  f.add({ hot_fields: { from: 'Copy <copy@example.test>' } });
  f.due();
  const current = await f.makeService().check(a.id);
  expect(current).toMatchObject({ state: 'draft_ready', other_reply_count: 1 });
  expect((await boot().reply(choice, client)).id).toBe(a.id);
  const { content } = await f.drafts.get({ draft_id: current.draft_id }, f.principal);
  expect(content.to).toEqual([choice.recipient]);
  expect(content.cc ?? []).toEqual([]);
  expect(content.follow_up).toBeUndefined();
  f.add({ record_id: 'late', source_id: 'late' });
  expect((await f.service.check(a.id)).state).toBe('replied');
  expect(f.draftCount()).toBe(1);
});

it('permits rehearsal while starting a draft-only watch is disabled',async()=>{
  let enabled=false;
  const {f,service,choice}=await setup({
    privateDraftAllowed:(_token,mailbox,operation)=>mailbox==='work' && (enabled || operation==='preview'),
  });
  const sample=await service.rehearse({kind:'reply',choice},client);
  expect(sample.items.join(' ')).toContain(choice.recipient);
  await expect(service.reply(choice,client)).rejects.toMatchObject({code:'conflict'});
  expect((await f.service.list()).watches).toEqual([]);
  enabled=true;
  const watch=await service.reply(choice,client);
  enabled=false;
  f.due(watch.check_at);
  expect((await f.service.check(watch.id)).state).toBe('needs_attention');
  expect(f.draftCount()).toBe(0);
});

it('rehearses only an authorized reply choice, and rechecks the indexed thread each time',async()=>{
  const { f, service, choice }=await setup();
  const input={kind:'reply',choice};
  const sample=await service.rehearse(input,client);
  expect(sample.items.join(' ')).toContain(choice.recipient);
  expect(sample.items.join(' ')).not.toContain('copy@example.test');
  expect(sample.detail).toContain('No watch started');
  await expect(service.rehearse({...input,choice:{...choice,recipient:'someone-else@example.test'}},client)).rejects.toThrow();
  await expect(service.rehearse({...input,review:{}},client)).rejects.toThrow();
  await expect(service.rehearse({...input,choice:{...choice,timing:{...choice.timing,date:'2026-11-01'}}},client)).rejects.toThrow(/future/);
  f.allow(false);
  await expect(service.rehearse(input,client)).rejects.toThrow();
  f.allow(true);
  f.add();
  await expect(service.rehearse(input,client)).rejects.toThrow(/newer messages/);
  await expect(service.reply(choice,client)).rejects.toThrow(/newer messages/);
  expect((await f.service.list()).watches).toEqual([]);
  expect(f.draftCount()).toBe(0);
});

it('rechecks the conversation under the save lock, then pauses a watch on loss of authority', async () => {
  const { f, service, choice } = await setup();
  f.beforeWatch(async () => { f.add(); });
  await expect(service.reply(choice, client)).rejects.toThrow();
  expect((await f.service.get({ mail_ref: f.reference() })).watch).toBeNull();
  const next = await setup();
  const watch = await next.service.reply(next.choice, client);
  next.f.allow(false);
  next.f.due();
  expect((await next.f.service.check(watch.id)).state).toBe('needs_attention');
  expect(next.f.draftCount()).toBe(0);
});
