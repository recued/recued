import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { parseDishAiAutomation, type CaseAlert,type TemplateDraft } from '@recued/contracts';
import { caseLinkPattern, createWarehouseEventBus } from '@recued/warehouse-events';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { handleTriggersCreate, handleTriggersUpdate } from '../triggers/handler.js';
import { createEventTriggerDispatcher } from '../triggers/dispatcher.js';
import { createDish, updateDish } from '../dish-handler.js';
import { createDishContextStore } from '../dish-context-store.js';
import { createDishStore } from '../dish-store.js';
import { suggestTemplate } from '../ai-automation/suggest-template.js';

const minute = 60_000;
const rig = (alerts: CaseAlert[]) => {
  const db = new Database(':memory:');
  ensureChatSchema(db);
  const triggers = createEventTriggersStore(db);
  const dishStore = createDishStore(db);
  const dishes = { store: dishStore, contextStore: createDishContextStore(db), recipeAiAutomation: () => true };
  const source = createDish(dishes, { recipe_id: 'desk', publisher_id: 'local',
    ai_automation: { switched_over: true, grid: { preset: 'balanced' }, case_alerts: alerts } }).dish;
  let now = 1_800_000_000_000;
  const open = () => createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => now,
    { caseSteps: id => ({ alerts: dishStore.get(id)?.ai_automation?.case_alerts ?? [], links: triggers.list() }) });
  const store = open();
  const claim = (thread: string, sender = 'ana@shop.example') => store.claimSync({
    thread_key: 'thread:' + thread, dish_id: source.dish_id, sender, slug: 'shop', thread_id: thread,
  }).case.case_id;
  const id = claim('first');
  store.switchPlaybook(id, 'booking');
  const change = (action: 'book' | 'move', start: number, run_id?: string) => store.step(id, {
    kind: 'booking_made', action, at: now, booking: { app: 'calcom', id: 'visit', start }, ...(run_id && { run_id }),
  });
  return { db, store, claim, id, change, open, triggers, dishes, source, at: () => now, advance: (n: number) => { now += n * minute; } };
};

it('keeps a confirmed booking through restart, replaces a moved reminder and drops a cancelled one', () => {
  const r = rig([{ on: 'booking_confirmed' }, { on: 'before_booking', minutes: 30 }]);
  try {
    const at = r.at();
    r.change('book', at + 90 * minute, 'not-held');
    expect(r.store.caseSteps.next()).toBeUndefined();
    r.change('book', at + 90 * minute);
    expect(r.open().caseSteps.take()?.milestone).toBe('booking_confirmed');
    expect(r.store.hasPriorBooking(r.claim('again'))).toBe(true);
    expect(r.store.hasPriorBooking(r.claim('different','bob@shop.example'))).toBe(false);
    r.change('move', at + 120 * minute);
    r.advance(60);
    expect(r.store.caseSteps.take()).toBeUndefined();
    r.advance(30);
    expect(r.store.caseSteps.take()?.milestone).toBe('before_booking');
    expect(r.store.caseSteps.next()).toBeUndefined();
    r.change('move', at + 180 * minute);
    r.store.step(r.id, { kind:'booking_made', action:'cancel', at:r.at() });
    expect(r.store.caseSteps.next()).toBeUndefined();
  } finally { r.db.close(); }
});

it('retires the old appointment time even when the app returns no ID for the move', () => {
  const r = rig([{ on: 'before_booking', minutes: 30 }, { on: 'booking_moved' }]);
  try {
    r.change('book', r.at() + 90 * minute);
    expect(r.store.caseSteps.next()).toBeDefined();
    r.store.step(r.id, { kind: 'booking_made', action: 'move', at: r.at() });
    expect(r.store.caseSteps.next()).toBeUndefined();
  } finally { r.db.close(); }
});

it('does not start a handover branch when the owner declines an action', () => {
  const r = rig([{ on: 'handed_over' }]);
  try {
    r.store.step(r.id, { kind: 'no', cause: 'denied', at: r.at() });
    expect(r.store.caseSteps.next()).toBeUndefined();
  } finally { r.db.close(); }
});

it('silence counts from the latest sent reply and ends on a response or takeover', () => {
  const r = rig([{ on: 'no_reply', minutes: 120 }]);
  try {
    const sent = () => r.store.step(r.id, { kind:'reply_sent', by:'owner', offers_fix:false, at:r.at() });
    sent();
    r.advance(70);
    sent();
    r.advance(50);
    expect(r.open().caseSteps.take()).toBeUndefined();
    r.store.step(r.id, { kind:'message', read:{}, at:r.at() });
    expect(r.store.caseSteps.next()).toBeUndefined();
    sent();
    r.advance(120);
    expect(r.store.caseSteps.take()?.milestone).toBe('no_reply');
    sent();
    r.store.step(r.id, { kind:'take_over', at:r.at() });
    expect(r.store.caseSteps.next()).toBeUndefined();
  } finally { r.db.close(); }
});

it('uses the exact case event subscriber once and ignores broad subscribers and withdrawn links', async () => {
  const r = rig([]);
  const bus = createWarehouseEventBus();
  const runRecipe = vi.fn().mockResolvedValue(undefined);
  const dispatcher = createEventTriggerDispatcher({ bus, store: r.triggers, runtime: { runRecipe } });
  try {
    const target = createDish(r.dishes, { recipe_id: 'notify', publisher_id: 'local' }).dish;
    const deps = { store:r.triggers, dishStore:r.dishes.store, dispatcher };
    const ids = { dish_id:target.dish_id, recipe_id:target.recipe_id, publisher_id:'local' };
    const pattern = caseLinkPattern(r.source.dish_id, 'booking_confirmed');
    const { trigger } = await handleTriggersCreate(deps, { ...ids, enabled:true, pattern, after_dish_id:r.source.dish_id });
    await handleTriggersCreate(deps, { ...ids, pattern:'**', enabled:true });
    r.change('book',r.at()+minute);
    const item = r.store.caseSteps.take()!;
    expect(item.trigger_id).toBe(trigger.trigger_id);
    bus.emit({ platform:'case', slug:item.dish_id, entity_type:item.milestone, event_kind:'state_changed',
      record_id:item.case_id, at:r.at(), record:{ trigger_id:item.trigger_id, case_id:item.case_id, milestone:item.milestone } });
    await dispatcher.drained();
    expect(runRecipe).toHaveBeenCalledOnce();
    expect(runRecipe).toHaveBeenCalledWith(expect.objectContaining({ trigger_id:trigger.trigger_id, dish_id:target.dish_id }));
    r.change('book',r.at()+2*minute);
    await handleTriggersUpdate(deps, { trigger_id:trigger.trigger_id, enabled:false });
    expect(r.store.caseSteps.take()).toBeNull();
  } finally { dispatcher.dispose(); await dispatcher.drained(); r.db.close(); }
});

it('keeps model suggestions advisory and rejects malformed case timers', async () => {
  const call = vi.fn().mockResolvedValue({ kind:'booking', weekdays:true, alert:'no_reply', auto:true, note:'secret', inbox:'work' });
  const request = { description:'Book on weekdays', model:'slot_1' as const };
  expect(await suggestTemplate(call, request)).toEqual({ kind:'booking', weekdays:true, alert:'no_reply' });
  expect(call.mock.calls[0]?.[0]).toMatchObject({ 'llm.pin_slot':'slot_1' });
  await expect(suggestTemplate(async () => ({kind:'delete'}), request)).rejects.toThrow(/No matching/);
  expect(parseDishAiAutomation({ switched_over:true, grid:{ preset:'balanced' }, case_alerts:[{on:'no_reply',minutes:-1}] }).ok).toBe(false);
});

it('moves one owner reminder only, guards concurrent edits and cancels it on a reply even after a restart',()=>{
  const r=rig([{on:'no_reply',minutes:2880}]);
  try {
    const send=()=>r.store.step(r.id,{kind:'reply_sent',by:'owner',offers_fix:false,at:r.at()});
    send();
    const dish=r.source.dish_id;
    const item=r.store.caseSteps.reminder(dish,r.id)!;
    const input={automation_id:dish,case_id:r.id,id:item.id,due_at:item.due_at,minutes:1440 as const};
    expect(r.store.changeReminder(input).due_at).toBe(r.at()+1440*minute);
    expect(()=>r.store.changeReminder(input)).toThrow(/changed/);
    const again=r.open();
    r.advance(50);
    again.step(r.id,{kind:'message',read:{},at:r.at()});
    r.advance(1440);
    expect(again.caseSteps.take()).toBeUndefined();
    send();
    expect(again.caseSteps.reminder(dish,r.id)?.minutes).toBe(2880);
  } finally {r.db.close();}
});

it('shares encrypted copies across devices and consumes only the reviewed revision in the create transaction',async()=>{
  const r=rig([]);
  try {
    const base:TemplateDraft={kind:'booking',name:'Private booking draft',grid:{preset:'balanced'},weekdays:false,
      first:true,alternatives:false,notice:24,required:['need'],voice:'business',alerts:[]};
    const create={draft:base,base,reusable:false};
    const attempt={...create,request_id:'11572e14-a535-42c6-974e-791ddbe71bad'};
    const saved=await r.store.evidence.save(attempt);
    const first=saved.copies[0]!;
    expect(saved).toMatchObject({saved_id:first.id});
    expect(JSON.stringify(r.db.prepare('SELECT * FROM ai_playbook_templates').all())).not.toContain(base.name);
    const second=r.open().evidence;
    expect(await second.save(attempt)).toEqual(saved);
    await expect(second.save({...attempt,draft:{...base,first:false}})).rejects.toThrow(/changed/);
    expect((await second.shelf()).copies).toEqual([first]);
    const replacement={...create,id:first.id,revision:first.revision,draft:{...base,weekdays:true}};
    const latest=(await second.save(replacement)).copies[0]!;
    expect(()=>r.store.evidence.save(replacement)).toThrow(/another device/);
    expect(()=>r.store.evidence.save({id:first.id,revision:first.revision,remove:true})).toThrow(/another device/);
    const start=(revision:string)=>createDish(r.dishes,{recipe_id:'desk',name:'New',playbook_copy:{id:first.id,revision},
      ai_automation:r.source.ai_automation});
    expect(()=>start(first.revision)).toThrow(/another device/);
    start(latest.revision);
    expect(()=>start(latest.revision)).toThrow(/another device/);
    await expect(second.save(attempt)).rejects.toThrow(/changed/);
    expect(r.dishes.store.list()).toHaveLength(2);
    expect((await second.shelf()).copies).toEqual([]);
    expect(()=>second.save({...create,reusable:true,draft:{...base,note:'private'}})).toThrow();
  } finally {r.db.close();}
});

it('guards the active revision and shared draft even across a restore to identical settings',async()=>{
  const r=rig([]);
  try {
    const id=r.source.dish_id;
    const ai=r.source.ai_automation!;
    const repository=r.store.evidence;
    const history=await repository.history(id,ai);
    expect(history.versions[0]?.setup).toBe(false);
    const version=history.versions[0]!.id;
    const request={automation_id:id,version,draft:null,rule:'grid-normal-4'};
    const saved=await repository.saveRule(request,ai);
    expect(()=>r.open().evidence.saveRule(request,ai)).toThrow(/another device/);
    const change={...ai,grid:{preset:'cautious' as const}};
    const apply=(draft:string|null)=>updateDish(r.dishes,id,{ai_automation:change,expected_ai_automation:ai,
      expected_playbook:{version,draft,consume:true}});
    expect(()=>apply(null)).toThrow(/another device/);
    apply(saved.draft!.id);
    updateDish(r.dishes,id,{ai_automation:ai,expected_ai_automation:change});
    expect(()=>apply(null)).toThrow(/another device/);
    const current=await repository.history(id,ai);
    expect(current.draft).toBeUndefined();
    expect(current.versions.map(v=>v.rules?.grid.preset)).toEqual(['balanced','cautious','balanced']);
    expect(current.open).toBe(1);
    expect(r.store.actionsOfCase(r.id,1)).toEqual([]);
  } finally {r.db.close();}
});

it('restoring an old delay never re-arms a retired notice, including one moved by hand then turned off',()=>{
  const r=rig([{on:'no_reply',minutes:120}]);
  try {
    const id=r.source.dish_id;
    const change=(minutes?:number)=>updateDish(r.dishes,id,{ai_automation:{...r.source.ai_automation,
      case_alerts:minutes?[{on:'no_reply',minutes}]:[]}});
    const send=()=>r.store.step(r.id,{kind:'reply_sent',by:'owner',offers_fix:false,at:r.at()});
    send();
    change(1440);
    expect(r.store.caseSteps.next()).toBeUndefined();
    change(120);
    expect(r.open().caseSteps.reminder(id,r.id)).toBeUndefined();
    send();
    const item=r.store.caseSteps.reminder(id,r.id)!;
    const moved=r.store.changeReminder({automation_id:id,case_id:r.id,id:item.id,due_at:item.due_at,minutes:2880});
    change(1440);
    expect(r.store.caseSteps.next()).toBe(moved.due_at);
    change();
    change(120);
    r.advance(2880);
    expect(r.open().caseSteps.take()).toBeUndefined();
  } finally {r.db.close();}
});

it('refuses a reminder review if a recipe linked itself after the preview, preserving the queued task',async()=>{
  const r=rig([{on:'no_reply',minutes:120}]);
  try {
    const id=r.source.dish_id;
    const ai=r.source.ai_automation!;
    const history=await r.store.evidence.history(id,ai);
    const target=createDish(r.dishes,{recipe_id:'notify',publisher_id:'local'}).dish;
    const {trigger}=await handleTriggersCreate({store:r.triggers,dishStore:r.dishes.store},{
      dish_id:target.dish_id,recipe_id:target.recipe_id,publisher_id:'local',enabled:true,
      pattern:caseLinkPattern(id,'no_reply'),after_dish_id:id});
    r.store.step(r.id,{kind:'reply_sent',by:'owner',offers_fix:false,at:r.at()});
    expect(()=>updateDish(r.dishes,id,{ai_automation:{...ai,case_alerts:[{on:'no_reply',minutes:1440}]},
      expected_ai_automation:ai,expected_playbook:{version:history.versions[0]!.id,draft:null}})).toThrow(/connected|linked/);
    expect(r.dishes.store.get(id)?.ai_automation).toEqual(ai);
    r.advance(120);
    expect(r.store.caseSteps.take()?.trigger_id).toBe('');
    expect(r.store.caseSteps.take()?.trigger_id).toBe(trigger.trigger_id);
  } finally {r.db.close();}
});
