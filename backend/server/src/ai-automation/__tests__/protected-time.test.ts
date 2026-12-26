import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import type { AutomationMonitor } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import { createPrivateMonitors } from '../private-monitors.js';
import { createProtectedTime, type Protection } from '../protected-time.js';

const zone = 'America/Los_Angeles';
const sql:Database.Database[] = [];
afterEach(()=>{for (const db of sql.splice(0)) db.close();});
const fixture = () => {
  const db = new Database(':memory:');
  sql.push(db);
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  db.exec('CREATE TABLE ai_automation_cases(case_id TEXT,updated_at INTEGER,dish_id TEXT,state TEXT,life TEXT)');
  const block = {identity:'piano', start:Date.parse('2026-12-18T12:00-08:00'),end:Date.parse('2026-12-18T17:00-08:00')};
  const insert = db.prepare("INSERT INTO ai_automation_cases VALUES (?,1,'desk','open',?)");
  insert.run('one',JSON.stringify({playbook:'booking',booking:{start:block.start+60_000}}));
  insert.run('two',JSON.stringify({playbook:'booking'}));
  const key = randomBytes(32), event = {slug:'piano',record_id:'private-1'};
  const selected:Protection = {kind:'protection',event,desk:'desk',repeat:'weekly',duration:60};
  let permitted = true, at = block.start - 86_400_000, reads=0;
  const boot = () => {
    const protection = createProtectedTime(db,()=>{reads++;return block;});
    protection.register({dishes:()=>[{dish_id:'desk',recipe_id:'booking-recipe',enabled:true,
      ai_automation:{model_source_id:'slot_1',grid:{preset:'balanced'},playbook:'booking',switched_over:true,
        booking:{app:'calcom',event_type:'7'}}}],name:()=> 'Appointments'});
    const api = createPrivateMonitors({db,work,protection,workspace:'owner',key:()=>key,zone:()=>zone,now:()=>at,
      allowed:()=>permitted,activate:()=>true,origin:id=>({id,kind:'request',session_id:'session',message_id:'message',
        monitor:{kind:'protection',event},titles:[]})});
    const review = (selection:Protection=selected)=>api.command({action:'review',time_zone:zone,start_id:'a',selection});
    const change = (v:AutomationMonitor,action:'activate'|'pause'|'resume'|'stop') => api.command({action,id:v.id,revision:v.revision});
    return {api,review,change,allow:protection.allow};
  };
  return {db,boot,block,selected,revoke(){permitted=false;},reads:()=>reads,tick(){at+=61_000;}};
};
it('binds permission to one selected event and desk. Other desks and existing bookings remain unchanged',()=>{
  const w = fixture(), s = w.boot();
  expect(()=>s.review({...w.selected,event:{slug:'other',record_id:'other'}})).toThrow();
  expect(w.reads()).toBe(0);
  const review=s.review();
  expect(review.steps.join(' ')).toContain('1 existing booking');
  expect(JSON.stringify(review)).not.toContain('piano');
  const sample=s.api.rehearse({id:review.id,revision:review.revision});
  expect(sample.items[1]).toContain('Possible overlap');
  expect(sample.detail).toContain('1 open request');
  expect(JSON.stringify(sample)).not.toMatch(/piano|private-1/);
  expect(s.allow('desk',w.block.start)).toBe(true);
  const active=s.change(review,'activate');
  const live=w.boot(), friday = Date.parse('2027-03-19T12:00-07:00');
  expect(live.allow('desk',friday-60*60_000)).toBe(true);
  expect(live.allow('desk',friday-59*60_000)).toBe(false);
  expect(live.allow('desk',friday+5*60*60_000)).toBe(true);
  expect(live.allow('another',friday)).toBe(true);
  const paused=live.change(active,'pause');
  const before=w.reads();
  expect(live.allow('desk',friday+86_400_000)).toBe(false);
  expect(w.reads()).toEqual(before);
  const resumed=live.change(paused,'resume');
  expect(live.allow('desk',friday+86_400_000)).toBe(true);
  w.revoke();
  expect(live.allow('desk',friday+86_400_000)).toBe(false);
  live.change(resumed,'stop');
  expect(live.allow('desk',friday)).toBe(true);
  expect(w.db.prepare('SELECT count(*) FROM ai_automation_cases').pluck().get()).toBe(2);
});
it('rejects a moved block before activation, then holds on an unexpected calendar change without exposing the reason',()=>{
  const w=fixture(),s=w.boot();
  const draft=s.review();
  w.block.start+=60_000;
  expect(()=>s.api.rehearse({id:draft.id,revision:draft.revision})).toThrow();
  expect(()=>s.change(draft,'activate')).toThrow();
  w.block.start-=60_000;
  s.change(draft,'activate');
  w.block.identity='replacement';
  expect(s.allow('desk',w.block.end+60_000)).toBe(false);
  w.tick();
  s.api.tick(()=>false);
  const result=s.api.status().entries[0]!;
  expect(result.state).toBe('held');
  expect(JSON.stringify(result)).not.toContain('piano');
  expect(()=>s.change(result,'resume')).toThrow();
});
